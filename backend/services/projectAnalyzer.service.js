import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import AdmZip from 'adm-zip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SKIP_DIRS = /(^|\/)(node_modules|\.git|\.next|dist|build|__pycache__|\.venv|venv|coverage|\.idea|\.vscode)(\/|$)/i;

const LANG_MAP = {
  '.js': { name: 'JavaScript', color: '#f7df1e' },
  '.mjs': { name: 'JavaScript', color: '#f7df1e' },
  '.cjs': { name: 'JavaScript', color: '#f7df1e' },
  '.jsx': { name: 'React JSX', color: '#38bdf8' },
  '.ts': { name: 'TypeScript', color: '#3178c6' },
  '.tsx': { name: 'React TSX', color: '#38bdf8' },
  '.py': { name: 'Python', color: '#22c55e' },
  '.java': { name: 'Java', color: '#f59e0b' },
  '.go': { name: 'Go', color: '#06b6d4' },
  '.rs': { name: 'Rust', color: '#ea580c' },
  '.cpp': { name: 'C++', color: '#a855f7' },
  '.c': { name: 'C', color: '#64748b' },
  '.cs': { name: 'C#', color: '#8b5cf6' },
  '.php': { name: 'PHP', color: '#6366f1' },
  '.rb': { name: 'Ruby', color: '#ef4444' },
  '.html': { name: 'HTML', color: '#f97316' },
  '.css': { name: 'CSS', color: '#ec4899' },
  '.scss': { name: 'SCSS', color: '#ec4899' },
  '.sql': { name: 'SQL', color: '#14b8a6' },
  '.sh': { name: 'Shell', color: '#84cc16' },
};

const VULN_RULES = [
  {
    id: 'SEC-001',
    title: 'Hardcoded Secret or API Key',
    severity: 'HIGH',
    regex: /(?:AIza[0-9A-Za-z\-_]{30,}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|(?:jwt_secret|api_key|secret_key|db_pass(?:word)?)\s*[:=]\s*['"][^'"]{6,}['"])/i,
    description: 'Potential hardcoded credential, API key, or secret token detected in source code.',
    fix: 'Move sensitive credentials to environment variables (.env) and load via process.env / os.environ.',
  },
  {
    id: 'SEC-002',
    title: 'Dangerous Dynamic Code / Shell Execution',
    severity: 'HIGH',
    regex: /\b(?:eval\s*\(|new\s+Function\s*\(|os\.system\s*\(|subprocess\.(?:Popen|run|call)\s*\([^)]*shell\s*=\s*True)/,
    description: 'Unsafe dynamic code evaluation or shell command execution can lead to Remote Code Execution (RCE).',
    fix: 'Replace eval()/shell=True with safe parsers or parameterized argument arrays.',
  },
  {
    id: 'SEC-003',
    title: 'Potential SQL Injection Pattern',
    severity: 'HIGH',
    regex: /(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^;`"'\n]*(\$\{|\+\s*[a-zA-Z_]\w*)/i,
    description: 'SQL query appears to concatenate or interpolate variables directly into the query string.',
    fix: 'Use parameterized queries or prepared statements instead of string concatenation.',
  },
  {
    id: 'SEC-004',
    title: 'Potential Cross-Site Scripting (XSS) Sink',
    severity: 'MEDIUM',
    regex: /(?:dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()/,
    description: 'Direct DOM HTML injection sink detected without explicit sanitization.',
    fix: 'Sanitize HTML with DOMPurify or use safe text rendering APIs.',
  },
  {
    id: 'SEC-005',
    title: 'Disabled TLS / SSL Certificate Verification',
    severity: 'MEDIUM',
    regex: /(?:rejectUnauthorized\s*:\s*false|verify\s*=\s*False)/,
    description: 'TLS certificate validation is disabled, exposing connections to Man-in-the-Middle attacks.',
    fix: 'Enable strict TLS verification in production requests.',
  },
];

export const deriveGradeFromScore = (score) => {
  if (score >= 93) return 'Grade A+';
  if (score >= 87) return 'Grade A';
  if (score >= 80) return 'Grade B+';
  if (score >= 70) return 'Grade B';
  if (score >= 55) return 'Grade C+';
  if (score >= 40) return 'Grade C';
  if (score >= 26) return 'Grade D';
  return 'Grade F';
};

/**
 * Resolve uploaded executable/archive path on local disk or Vercel /tmp
 */
export function resolveUploadedFilePath(fileUrl) {
  if (!fileUrl) return null;
  const cleanRel = fileUrl.replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '');
  const base = path.basename(cleanRel);
  const candidates = [
    path.resolve(__dirname, '../uploads/executables', base),
    path.resolve(process.cwd(), cleanRel),
    path.resolve(process.cwd(), 'backend', cleanRel),
    path.resolve('/tmp', cleanRel),
    path.resolve('/tmp/uploads/executables', base),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      return p;
    }
  }
  return null;
}

function scanSourceText(fileName, content, vulnerabilities) {
  for (const rule of VULN_RULES) {
    if (rule.regex.test(content)) {
      vulnerabilities.push({
        id: rule.id,
        title: rule.title,
        severity: rule.severity,
        file: fileName,
        description: rule.description,
        fix: rule.fix,
      });
    }
  }

  // Low severity: excessive TODO/FIXME or leftover debug logs
  if (/\b(TODO|FIXME)\b/.test(content)) {
    vulnerabilities.push({
      id: 'QUAL-001',
      title: 'Unresolved TODO / FIXME Marker',
      severity: 'LOW',
      file: fileName,
      description: 'Incomplete implementation or pending task marker found in source file.',
      fix: 'Complete pending implementation or track in issue tracker before release.',
    });
  }
}

/**
 * Analyze an uploaded project file (.zip, .jar, source file, or .exe/.bin)
 * Returns real file inventory, detected stack, vulnerabilities, code composition, and score.
 */
export async function analyzeUploadedArtifact(project, filePath) {
  const vulnerabilities = [];
  const langLines = new Map();
  const langSamples = new Map();
  const frameworks = new Set();
  const buildTools = new Set();
  const includedArtifacts = [];

  let fileCount = 0;
  let totalLines = 0;
  let hasTests = Boolean(project.testCmd && project.testCmd.trim());
  let hasReadme = false;
  let hasManifest = false;
  let hasDocker = false;
  let hasEnvFileCommitted = false;
  let isBinaryExecutable = false;
  let binaryValidHeader = false;

  const ext = filePath ? path.extname(filePath).toLowerCase() : '';

  if (filePath && (ext === '.zip' || ext === '.jar')) {
    try {
      const zip = new AdmZip(filePath);
      const entries = zip.getEntries();

      for (const entry of entries) {
        if (entry.isDirectory) continue;
        const entryName = entry.entryName.replace(/\\/g, '/');
        if (SKIP_DIRS.test(entryName)) continue;

        fileCount++;
        const base = path.basename(entryName).toLowerCase();
        const entryExt = path.extname(entryName).toLowerCase();

        if (base === 'package.json') {
          hasManifest = true;
          buildTools.add('npm / Node.js');
          includedArtifacts.push('package.json');
          try {
            const pkg = JSON.parse(entry.getData().toString('utf8'));
            const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
            if (deps.react) frameworks.add('React');
            if (deps.next) frameworks.add('Next.js');
            if (deps.express) frameworks.add('Express');
            if (deps.mongoose || deps.mongodb) frameworks.add('MongoDB');
            if (deps.tailwindcss) frameworks.add('Tailwind CSS');
            if (deps.vite) buildTools.add('Vite');
            if (deps.jest || deps.vitest || deps.mocha || pkg.scripts?.test) hasTests = true;
          } catch { /* ignore malformed package.json */ }
        } else if (base === 'requirements.txt' || base === 'pyproject.toml') {
          hasManifest = true;
          buildTools.add('pip / Python');
          includedArtifacts.push(base);
          const reqTxt = entry.getData().toString('utf8').toLowerCase();
          if (reqTxt.includes('fastapi')) frameworks.add('FastAPI');
          if (reqTxt.includes('django')) frameworks.add('Django');
          if (reqTxt.includes('flask')) frameworks.add('Flask');
          if (reqTxt.includes('pytest')) hasTests = true;
        } else if (base === 'pom.xml' || base === 'build.gradle') {
          hasManifest = true;
          buildTools.add(base === 'pom.xml' ? 'Maven' : 'Gradle');
          includedArtifacts.push(base);
        } else if (base.startsWith('readme')) {
          hasReadme = true;
          includedArtifacts.push(path.basename(entryName));
        } else if (base === 'dockerfile' || base === 'docker-compose.yml') {
          hasDocker = true;
          buildTools.add('Docker');
          includedArtifacts.push(path.basename(entryName));
        } else if (base === '.env') {
          hasEnvFileCommitted = true;
          vulnerabilities.push({
            id: 'SEC-006',
            title: 'Committed .env File in Archive',
            severity: 'MEDIUM',
            file: entryName,
            description: 'Environment secrets file (.env) was packaged inside the uploaded archive.',
            fix: 'Exclude .env from archives and provide a sanitized .env.example template instead.',
          });
        }

        if (/\.(test|spec)\.[jt]sx?$/i.test(base) || /^test_.*\.py$/i.test(base)) {
          hasTests = true;
        }

        if (LANG_MAP[entryExt] && entry.header.size <= 256 * 1024) {
          const text = entry.getData().toString('utf8');
          const lines = text.split(/\r?\n/).length;
          totalLines += lines;
          const langInfo = LANG_MAP[entryExt];
          langLines.set(langInfo.name, (langLines.get(langInfo.name) || 0) + lines);
          if (!langSamples.has(langInfo.name)) {
            langSamples.set(langInfo.name, text.split(/\r?\n/).slice(0, 8).join('\n'));
          }
          scanSourceText(entryName, text, vulnerabilities);
        }
      }
    } catch (zipErr) {
      vulnerabilities.push({
        id: 'PKG-001',
        title: 'Corrupted or Unreadable Archive',
        severity: 'MEDIUM',
        file: path.basename(filePath),
        description: `Could not extract archive contents: ${zipErr.message}`,
        fix: 'Re-package the project as a standard .zip archive.',
      });
    }
  } else if (filePath && LANG_MAP[ext]) {
    fileCount = 1;
    const text = fs.readFileSync(filePath, 'utf8');
    totalLines = text.split(/\r?\n/).length;
    const langInfo = LANG_MAP[ext];
    langLines.set(langInfo.name, totalLines);
    langSamples.set(langInfo.name, text.split(/\r?\n/).slice(0, 8).join('\n'));
    includedArtifacts.push(path.basename(filePath));
    scanSourceText(path.basename(filePath), text, vulnerabilities);
  } else if (filePath) {
    isBinaryExecutable = true;
    fileCount = 1;
    const stat = fs.statSync(filePath);
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    const magic = buf.toString('hex').toLowerCase();
    // MZ (PE .exe/.dll), ELF (\x7fELF), or Mach-O
    binaryValidHeader = magic.startsWith('4d5a') || magic === '7f454c46';
    includedArtifacts.push(`${path.basename(filePath)} (${Math.max(1, Math.round(stat.size / 1024))} KB)`);
    if (!binaryValidHeader && stat.size < 100) {
      vulnerabilities.push({
        id: 'BIN-001',
        title: 'Empty or Invalid Binary Artifact',
        severity: 'HIGH',
        file: path.basename(filePath),
        description: 'Uploaded binary does not contain a valid executable header or meaningful payload.',
        fix: 'Upload a valid compiled binary (.exe, .jar) or source .zip archive.',
      });
    }
  }

  // Compute objective score (0 - 100)
  let score = 50;
  if (isBinaryExecutable) {
    score = binaryValidHeader ? 78 : 35;
    if (project.majorStack) score += 6;
    if (project.runCommand) score += 5;
    if (project.description && project.description.length >= 40) score += 5;
  } else if (filePath && totalLines === 0) {
    score = 22; // Archive had no readable source files
  } else {
    if (totalLines >= 200) score += 18;
    else if (totalLines >= 50) score += 12;
    else if (totalLines > 0) score += 5;

    if (hasManifest) score += 10;
    if (hasTests) score += 10;
    if (hasReadme) score += 5;
    if (hasDocker) score += 5;
    if (project.installCmd || project.runCommand) score += 4;
  }

  // Deduct points for vulnerabilities found
  const highCount = vulnerabilities.filter((v) => v.severity === 'HIGH').length;
  const medCount = vulnerabilities.filter((v) => v.severity === 'MEDIUM').length;
  const lowCount = vulnerabilities.filter((v) => v.severity === 'LOW').length;
  score -= highCount * 12 + medCount * 6 + lowCount * 2;
  score = Math.min(98, Math.max(10, score));

  const grade = deriveGradeFromScore(score);

  // Build code composition from actual scanned languages
  const totalLangLines = Array.from(langLines.values()).reduce((a, b) => a + b, 0) || 1;
  const codeComposition = Array.from(langLines.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([language, lines]) => {
      const color = Object.values(LANG_MAP).find((l) => l.name === language)?.color || '#38bdf8';
      return {
        language,
        percentage: Math.max(1, Math.round((lines / totalLangLines) * 100)),
        color,
        description: `${lines} lines scanned across project source files.`,
        sampleCode: langSamples.get(language) || `// ${language} source module`,
      };
    });

  const detectedLanguages = Array.from(langLines.keys());
  const primaryLanguage = detectedLanguages[0] || project.majorStack || 'JavaScript';

  return {
    score,
    grade,
    fileCount,
    totalLines,
    hasTests,
    hasReadme,
    hasManifest,
    hasDocker,
    hasEnvFileCommitted,
    isBinaryExecutable,
    binaryValidHeader,
    includedArtifacts,
    vulnerabilities: vulnerabilities.slice(0, 25),
    codeComposition,
    techStack: {
      detected_languages: detectedLanguages.length > 0 ? detectedLanguages : [primaryLanguage],
      primary_language: primaryLanguage,
      frameworks: Array.from(frameworks),
      build_tools: Array.from(buildTools),
      has_tests: hasTests,
      runtime: primaryLanguage === 'Python' ? 'Python 3.11' : 'Node.js v20',
      file_count: fileCount,
      total_lines: totalLines,
    },
    counts: { highCount, medCount, lowCount },
  };
}
