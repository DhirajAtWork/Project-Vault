import express from 'express';
import { protect, authorizeRoles } from '../middleware/authMiddleware.js';
import {
  getStudentAnalytics,
  getRecruiterAnalytics,
  updateCollaborationStatus,
  createCollaborationRequest,
  confirmRecruiterCollaboration,
} from '../controllers/analyticsController.js';

const router = express.Router();

// Student Analytics routes
router.get('/student', protect, authorizeRoles('student', 'admin'), getStudentAnalytics);
router.patch('/collaborations/:id/status', protect, authorizeRoles('student', 'admin'), updateCollaborationStatus);

// Recruiter routes
router.get('/recruiter', protect, authorizeRoles('recruiter', 'admin'), getRecruiterAnalytics);
router.post('/collaborations', protect, authorizeRoles('recruiter', 'admin'), createCollaborationRequest);
router.patch('/recruiter/collaborations/:id/confirm', protect, authorizeRoles('recruiter', 'admin'), confirmRecruiterCollaboration);

export default router;
