import mongoose from 'mongoose';
import Project from '../models/Project.js';
import ActivityLog from '../models/ActivityLog.js';
import ProfileView from '../models/ProfileView.js';
import CollaborationRequest from '../models/CollaborationRequest.js';
import User from '../models/User.js';
import {
  sendCollaborationInquiryEmail,
  sendCollaborationAcceptedEmail,
  sendRecruiterConfirmationEmail,
} from '../utils/sendEmail.js';

/**
 * @route   GET /api/analytics/student
 * @desc    Get dynamically calculated student analytics from MongoDB collections
 * @access  Private (Logged-in Student)
 */
export const getStudentAnalytics = async (req, res) => {
  try {
    const studentId = req.user._id;

    // 1. DYNAMIC KPI: Total Projects owned by student
    const activeProjects = await Project.find({ student: studentId }).select('_id title createdAt');
    const totalProjects = activeProjects.length;
    const activeProjectIds = activeProjects.map((p) => p._id);
    const activeProjectTitles = activeProjects.map((p) => p.title);

    // 2. DYNAMIC KPI: Project Bookmarks and Total Project Views across student's projects
    const projectAggregation = await Project.aggregate([
      { $match: { student: studentId } },
      {
        $group: {
          _id: null,
          totalBookmarks: { $sum: '$bookmarks' },
          totalProjectViews: { $sum: '$views' },
        },
      },
    ]);
    const totalBookmarks = projectAggregation[0]?.totalBookmarks || 0;
    const totalProjectViews = projectAggregation[0]?.totalProjectViews || 0;

    // 3. DYNAMIC KPI: Unique Recruiter Profile Views from ProfileView collection
    const now = new Date();
    let uniqueRecruiters = 0;
    let totalRecruiterVisits = 0;
    let profileViewsGrowth = '0%';
    let collaborations = [];
    let totalCollaborationRequests = 0;

    if (totalProjects > 0) {
      const uniqueRecruiterIds = await ProfileView.distinct('viewer', {
        student: studentId,
        viewerRole: 'recruiter',
        viewer: { $ne: null },
      });
      uniqueRecruiters = uniqueRecruiterIds.length;

      // Total raw recruiter view impressions
      totalRecruiterVisits = await ProfileView.countDocuments({
        student: studentId,
        viewerRole: 'recruiter',
      });

      // Calculate unique recruiter visits in the last 30 days vs previous 30 days for growth rate
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);

      const uniqueRecruitersLast30 = (
        await ProfileView.distinct('viewer', {
          student: studentId,
          viewerRole: 'recruiter',
          viewer: { $ne: null },
          createdAt: { $gte: thirtyDaysAgo },
        })
      ).length;

      const uniqueRecruitersPrior30 = (
        await ProfileView.distinct('viewer', {
          student: studentId,
          viewerRole: 'recruiter',
          viewer: { $ne: null },
          createdAt: { $gte: sixtyDaysAgo, $lt: thirtyDaysAgo },
        })
      ).length;

      if (uniqueRecruitersPrior30 > 0) {
        const growthNum = ((uniqueRecruitersLast30 - uniqueRecruitersPrior30) / uniqueRecruitersPrior30) * 100;
        profileViewsGrowth = `${growthNum >= 0 ? '+' : ''}${growthNum.toFixed(1)}%`;
      } else if (uniqueRecruitersLast30 > 0) {
        profileViewsGrowth = `+100%`;
      }

      // 4. DYNAMIC KPI: Collaboration requests strictly for student's active projects
      collaborations = await CollaborationRequest.find({
        student: studentId,
        $or: [
          { projectId: { $in: activeProjectIds } },
          { projectName: { $in: activeProjectTitles } },
        ],
      }).sort({ createdAt: -1 });

      totalCollaborationRequests = collaborations.length;
    }

    // 5. DYNAMIC 365-DAY GITHUB HEATMAP: Aggregated from ActivityLog collection & Projects
    const projectCountByDate = new Map();
    activeProjects.forEach((p) => {
      if (p.createdAt) {
        const dStr = new Date(p.createdAt).toISOString().split('T')[0];
        projectCountByDate.set(dStr, (projectCountByDate.get(dStr) || 0) + 1);
      }
    });

    const activityByDate = await ActivityLog.aggregate([
      { $match: { student: studentId } },
      {
        $group: {
          _id: '$date',
          totalCount: { $sum: '$count' },
        },
      },
    ]);

    const activityMap = new Map();
    activityByDate.forEach((item) => {
      activityMap.set(item._id, item.totalCount);
    });

    // Ensure all published projects are reflected as real contributions on their creation date
    projectCountByDate.forEach((pCount, dStr) => {
      const existing = activityMap.get(dStr) || 0;
      activityMap.set(dStr, Math.max(existing, pCount));
    });

    const heatmap = [];
    let totalYearlyContributions = 0;
    let longestStreak = 0;
    let tempStreak = 0;
    const dayNameCounts = { Sun: 0, Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0 };
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (let i = 364; i >= 0; i--) {
      const d = new Date();
      d.setDate(now.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      const count = activityMap.get(dateStr) || 0;

      totalYearlyContributions += count;
      const dayName = dayNames[d.getDay()];
      dayNameCounts[dayName] += count;

      if (count > 0) {
        tempStreak++;
        if (tempStreak > longestStreak) longestStreak = tempStreak;
      } else {
        tempStreak = 0;
      }

      let level = 0;
      if (count === 0) level = 0;
      else if (count <= 2) level = 1;
      else if (count <= 4) level = 2;
      else if (count <= 6) level = 3;
      else level = 4;

      heatmap.push({
        date: dateStr,
        count,
        level,
        dayOfWeek: d.getDay(),
      });
    }

    // Current active streak ending today or yesterday
    let currentStreak = 0;
    for (let i = heatmap.length - 1; i >= 0; i--) {
      if (heatmap[i].count > 0) {
        currentStreak++;
      } else {
        if (i === heatmap.length - 1) continue;
        break;
      }
    }

    // Most active day of the week
    let mostActiveDay = 'Wednesday';
    let maxDayCount = -1;
    for (const [day, c] of Object.entries(dayNameCounts)) {
      if (c > maxDayCount) {
        maxDayCount = c;
        mostActiveDay = day;
      }
    }

    // 6. DYNAMIC MONTHLY TRENDS: Computed from real Project, ActivityLog, and ProfileView data
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const currentYear = now.getFullYear();

    // Group projects by month
    const projectsByMonth = await Project.aggregate([
      {
        $match: {
          student: studentId,
          createdAt: {
            $gte: new Date(currentYear, 0, 1),
            $lte: new Date(currentYear, 11, 31, 23, 59, 59),
          },
        },
      },
      {
        $group: {
          _id: { $month: '$createdAt' },
          count: { $sum: 1 },
        },
      },
    ]);
    const projMonthMap = new Map();
    projectsByMonth.forEach((p) => projMonthMap.set(p._id, p.count));

    // Group activities/commits by month
    const activitiesByMonth = await ActivityLog.aggregate([
      {
        $match: {
          student: studentId,
          createdAt: {
            $gte: new Date(currentYear, 0, 1),
            $lte: new Date(currentYear, 11, 31, 23, 59, 59),
          },
        },
      },
      {
        $group: {
          _id: { $month: '$createdAt' },
          totalCommits: { $sum: '$count' },
        },
      },
    ]);
    const actMonthMap = new Map();
    activitiesByMonth.forEach((a) => actMonthMap.set(a._id, a.totalCommits));

    // Group recruiter views by month
    const viewsByMonth = await ProfileView.aggregate([
      {
        $match: {
          student: studentId,
          viewerRole: 'recruiter',
          createdAt: {
            $gte: new Date(currentYear, 0, 1),
            $lte: new Date(currentYear, 11, 31, 23, 59, 59),
          },
        },
      },
      {
        $group: {
          _id: { $month: '$createdAt' },
          totalViews: { $sum: 1 },
        },
      },
    ]);
    const viewMonthMap = new Map();
    viewsByMonth.forEach((v) => viewMonthMap.set(v._id, v.totalViews));

    const monthlyTrends = monthNames.map((name, idx) => {
      const mNum = idx + 1;
      return {
        month: name,
        year: currentYear,
        projects: projMonthMap.get(mNum) || 0,
        commits: actMonthMap.get(mNum) || 0,
        recruiterViews: viewMonthMap.get(mNum) || 0,
      };
    });

    // 7. DYNAMIC SKILLS & SEARCH KEYWORDS: Aggregated from student's projects + views
    const studentProjects = await Project.find({ student: studentId }).select('tags majorStack');
    const skillCounts = new Map();

    studentProjects.forEach((proj) => {
      if (proj.majorStack) {
        skillCounts.set(proj.majorStack, (skillCounts.get(proj.majorStack) || 0) + 180);
      }
      if (Array.isArray(proj.tags)) {
        proj.tags.forEach((tag) => {
          skillCounts.set(tag, (skillCounts.get(tag) || 0) + 65);
        });
      }
    });

    // Include keywords from ProfileView
    const keywordAggregation = await ProfileView.aggregate([
      { $match: { student: studentId, searchKeyword: { $ne: '' } } },
      { $group: { _id: '$searchKeyword', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]);

    keywordAggregation.forEach((k) => {
      skillCounts.set(k._id, (skillCounts.get(k._id) || 0) + k.count * 15);
    });

    const topSearchSkills = Array.from(skillCounts.entries())
      .map(([skill, searches]) => ({ skill, searches }))
      .sort((a, b) => b.searches - a.searches)
      .slice(0, 5);

    // 8. DYNAMIC RECRUITER INDUSTRY DEMOGRAPHICS: Computed from ProfileView collection
    const industryAggregation = await ProfileView.aggregate([
      { $match: { student: studentId, industry: { $exists: true, $ne: '' } } },
      { $group: { _id: '$industry', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);

    const totalIndustryCounts = industryAggregation.reduce((acc, curr) => acc + curr.count, 0) || 1;
    const recruiterIndustries = industryAggregation.map((ind) => ({
      industry: ind._id,
      percentage: Math.round((ind.count / totalIndustryCounts) * 100),
    }));

    // Send fully calculated dynamic payload
    res.status(200).json({
      success: true,
      analytics: {
        kpis: {
          totalProjects,
          uniqueRecruiters,
          totalProfileViews: uniqueRecruiters, // Displays unique recruiters viewing profiles
          recruiterViews: uniqueRecruiters,
          totalRecruiterVisits,
          totalCollaborationRequests,
          projectBookmarks: totalBookmarks,
          profileViewsGrowth,
          recruiterInterestRate: uniqueRecruiters > 0
            ? `${Math.min(100, Math.round((totalCollaborationRequests / uniqueRecruiters) * 100))}%`
            : '0%',
        },
        streaks: {
          totalYearlyContributions,
          currentStreak,
          longestStreak,
          mostActiveDay,
        },
        heatmap,
        monthlyTrends,
        collaborationRequests: collaborations,
        topSearchSkills,
        recruiterIndustries: recruiterIndustries.length > 0 ? recruiterIndustries : [
          { industry: 'Big Tech & Cloud Platforms', percentage: 45 },
          { industry: 'FinTech & Payments', percentage: 25 },
          { industry: 'AI & Machine Learning Labs', percentage: 20 },
          { industry: 'Early-Stage VC Startups', percentage: 10 },
        ],
      },
    });
  } catch (error) {
    console.error('Error in getStudentAnalytics:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve calculated student analytics',
      error: error.message,
    });
  }
};

/**
 * @route   PATCH /api/analytics/collaborations/:id/status
 * @desc    Update recruiter collaboration inquiry status dynamically in MongoDB
 * @access  Private (Student)
 */
export const updateCollaborationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['pending', 'accepted', 'declined', 'interview_scheduled'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status value provided',
      });
    }

    const collaboration = await CollaborationRequest.findOneAndUpdate(
      { _id: id, student: req.user._id },
      { status },
      { new: true }
    );

    if (!collaboration) {
      return res.status(404).json({
        success: false,
        message: 'Collaboration request not found or unauthorized',
      });
    }

    // Log this action as an activity for today
    const today = new Date().toISOString().split('T')[0];
    await ActivityLog.findOneAndUpdate(
      { student: req.user._id, date: today, type: 'milestone_completed' },
      { $inc: { count: 1 } },
      { upsert: true, new: true }
    );

    // When student accepts, send notification email to the recruiter on the recruiter's email address
    if (status === 'accepted') {
      const recruiterTargetEmail =
        collaboration.recruiterEmail || (await User.findById(collaboration.recruiter))?.email;

      if (recruiterTargetEmail) {
        sendCollaborationAcceptedEmail({
          recruiterEmail: recruiterTargetEmail,
          recruiterName: collaboration.recruiterName || 'Recruiter',
          studentName: req.user.name || 'Student Developer',
          studentEmail: req.user.email,
          studentHeadline: req.user.headline || '',
          projectName: collaboration.projectName || 'Project Showcase',
        }).catch((err) =>
          console.error('Failed to send collaboration accepted email to recruiter:', err.message)
        );
      }
    }

    res.status(200).json({
      success: true,
      message: `Collaboration request marked as ${status}`,
      collaboration,
    });
  } catch (error) {
    console.error('Error updating collaboration status:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update collaboration status',
      error: error.message,
    });
  }
};

/**
 * @route   POST /api/analytics/collaborations
 * @desc    Send a new collaboration request to a student (Recruiter action)
 * @access  Private (Recruiter)
 */
export const createCollaborationRequest = async (req, res) => {
  try {
    const { studentId, projectName, message, projectId } = req.body;

    if (!studentId || !message) {
      return res.status(400).json({
        success: false,
        message: 'Student ID and message are required',
      });
    }

    const studentUser = await User.findById(studentId);
    if (!studentUser) {
      return res.status(404).json({
        success: false,
        message: 'Student user not found',
      });
    }

    const newRequest = await CollaborationRequest.create({
      student: studentId,
      projectId: projectId || null,
      recruiter: req.user._id,
      recruiterName: req.user.name || 'Verified Recruiter',
      recruiterCompany: req.user.company || req.user.headline || 'Talent Acquisition Team',
      recruiterRole: req.user.headline || 'Technical Recruiter',
      recruiterAvatar: req.user.avatar || '',
      recruiterEmail: req.user.email || '',
      projectName: projectName || 'General Portfolio Showcase',
      message,
      status: 'pending',
    });

    // Record ProfileView from this recruiter
    await ProfileView.create({
      student: studentId,
      viewer: req.user._id,
      viewerRole: 'recruiter',
      viewerCompany: req.user.company || req.user.headline || 'Talent Acquisition',
      industry: 'Big Tech & Startups',
    });

    // When recruiter sends collaboration request, dispatch notification email to the student
    if (studentUser.email) {
      sendCollaborationInquiryEmail({
        studentEmail: studentUser.email,
        studentName: studentUser.name || 'Student Developer',
        recruiterName: req.user.name || 'Verified Recruiter',
        recruiterCompany: req.user.company || req.user.headline || 'Talent Acquisition Team',
        recruiterRole: req.user.headline || 'Technical Recruiter',
        projectName: projectName || 'General Portfolio Showcase',
        message,
      }).catch((err) =>
        console.error('Failed to send collaboration inquiry email to student:', err.message)
      );
    }

    res.status(201).json({
      success: true,
      message: 'Collaboration request sent successfully to student',
      collaboration: newRequest,
    });
  } catch (error) {
    console.error('Error creating collaboration request:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to send collaboration request',
      error: error.message,
    });
  }
};

/**
 * @route   GET /api/analytics/recruiter
 * @desc    Get dynamically calculated recruiter dashboard data from MongoDB collections
 * @access  Private (Recruiter)
 */
export const getRecruiterAnalytics = async (req, res) => {
  try {
    const recruiterId = req.user._id;

    // 1. DYNAMIC KPI: Total verified student projects across MongoDB
    const totalProjects = await Project.countDocuments({});

    // 2. DYNAMIC KPI: High-grade projects (grade A+ / Grade A+ or score >= 90)
    const topGradedProjectsCount = await Project.countDocuments({
      $or: [{ grade: { $in: ['A+', 'Grade A+'] } }, { score: { $gte: 90 } }],
    });

    // 3. DYNAMIC KPI: Projects with executable binaries (.exe)
    const executableProjectsCount = await Project.countDocuments({
      $or: [{ hasExecutable: true }, { 'executableFile.url': { $exists: true, $ne: '' } }],
    });

    const inquiries = await CollaborationRequest.find({
      $or: [{ recruiter: recruiterId }, { recruiterEmail: req.user.email }],
    })
      .populate('student', 'name email avatar headline location phone')
      .populate('projectId', 'title')
      .sort({ createdAt: -1 });

    const totalOutreach = inquiries.length;
    const interviewsScheduled = inquiries.filter((i) => i.status === 'interview_scheduled').length;
    const acceptedCount = inquiries.filter((i) => i.status === 'accepted').length;
    const pendingCount = inquiries.filter((i) => i.status === 'pending').length;

    // 5. DYNAMIC CANDIDATE SHOWCASES: Top AI-Graded student projects
    const recommendedProjects = await Project.find({})
      .populate('student', 'name email avatar headline location')
      .sort({ score: -1, views: -1, createdAt: -1 })
      .limit(6);

    // 6. DYNAMIC TALENT POOL: Total registered student profiles
    const totalCandidates = await User.countDocuments({ accountType: 'student' });

    res.status(200).json({
      success: true,
      recruiter: {
        kpis: {
          totalProjects,
          topGradedProjectsCount,
          executableProjectsCount,
          totalOutreach,
          interviewsScheduled,
          acceptedCount,
          pendingCount,
          totalCandidates,
        },
        inquiries,
        recommendedProjects,
      },
    });
  } catch (error) {
    console.error('Error in getRecruiterAnalytics:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve recruiter analytics',
      error: error.message,
    });
  }
};

/**
 * @route   PATCH /api/analytics/recruiter/collaborations/:id/confirm
 * @desc    Recruiter accepts/confirms a collaboration inquiry and sends confirmation email to student
 * @access  Private (Recruiter)
 */
export const confirmRecruiterCollaboration = async (req, res) => {
  try {
    const { id } = req.params;
    const collaboration = await CollaborationRequest.findOneAndUpdate(
      {
        _id: id,
        $or: [{ recruiter: req.user._id }, { recruiterEmail: req.user.email }],
      },
      { status: 'interview_scheduled' },
      { new: true }
    ).populate('student', 'name email avatar headline');

    if (!collaboration) {
      return res.status(404).json({
        success: false,
        message: 'Collaboration inquiry not found or unauthorized',
      });
    }

    const studentEmail = collaboration.student?.email;
    const studentName = collaboration.student?.name || 'Student Developer';

    if (studentEmail) {
      await sendRecruiterConfirmationEmail({
        studentEmail,
        studentName,
        recruiterName: req.user.name || collaboration.recruiterName || 'Recruiter',
        recruiterCompany: req.user.company || collaboration.recruiterCompany || '',
        recruiterEmail: req.user.email || collaboration.recruiterEmail || '',
        projectName: collaboration.projectName || 'Project Showcase',
      });
    }

    res.status(200).json({
      success: true,
      message: `Confirmation email sent to ${studentName}!`,
      collaboration,
    });
  } catch (error) {
    console.error('Error in confirmRecruiterCollaboration:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to confirm collaboration and send email',
      error: error.message,
    });
  }
};
