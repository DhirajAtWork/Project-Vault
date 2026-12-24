import express from 'express';
import { protect, authorizeRoles } from '../middleware/authMiddleware.js';
import { uploadSingleExecutable } from '../middleware/multerMiddleware.js';
import {
  createProject,
  getProjects,
  getProjectById,
  updateProject,
  deleteProject,
  uploadExecutable,
  evaluateProjectAi,
} from '../controllers/projectController.js';

import sandboxRoutes from './sandboxRoutes.js';

const router = express.Router();

// Mount Docker Sandbox sub-router (authenticated users only)
router.use('/:id/sandbox', protect, sandboxRoutes);

// Public / optional auth routes (scope === 'me' strictly requires authentication)
router.get('/', (req, res, next) => {
  if (req.query?.scope === 'me' || req.cookies?.token || req.headers?.authorization) {
    return protect(req, res, next);
  }
  next();
}, getProjects);

router.get('/:id', (req, res, next) => {
  if (req.cookies?.token || req.headers?.authorization) {
    return protect(req, res, next);
  }
  next();
}, getProjectById);

// AI Project Health & Quality Evaluation (generates Grade & Score)
router.post('/:id/evaluate-ai', protect, evaluateProjectAi);

// Protected routes (Student project creation & management)
router.post('/', protect, authorizeRoles('student', 'admin'), createProject);
router.put('/:id', protect, authorizeRoles('student', 'admin'), updateProject);
router.delete('/:id', protect, authorizeRoles('student', 'admin'), deleteProject);
router.post('/upload-executable', protect, authorizeRoles('student', 'admin'), uploadSingleExecutable, uploadExecutable);

export default router;
