import express from 'express';
import passport from 'passport';
import {
  registerUser,
  verifyOTP,
  resendOTP,
  forgotPassword,
  resetPassword,
  loginUser,
  googleAuth,
  githubAuth,
  passportOAuthSuccess,
  getCurrentUser,
  updateUserProfile,
  uploadAvatar,
  uploadMedia,
  logoutUser,
  requestEmailChange,
  verifyEmailChange,
  updateAccountType
} from '../controllers/authController.js';
import { protect } from '../middleware/authMiddleware.js';
import { uploadSingleAvatar, uploadSingleMedia } from '../middleware/multerMiddleware.js';
import {
  validateRegister,
  validateLogin,
  validateVerifyOtp,
  validateForgotPassword,
  validateResetPassword
} from '../middleware/validationMiddleware.js';

const router = express.Router();

/**
 * 1. Standard Credential Auth & OTP Routes (Using validation middleware)
 */
router.post('/register', validateRegister, registerUser);
router.post('/verify-otp', validateVerifyOtp, verifyOTP);
router.post('/resend-otp', resendOTP);
router.post('/forgot-password', validateForgotPassword, forgotPassword);
router.post('/reset-password', validateResetPassword, resetPassword);
router.post('/login', validateLogin, loginUser);
router.post('/logout', logoutUser);
router.get('/me', protect, getCurrentUser);
router.put('/profile', protect, updateUserProfile);
router.put('/account-type', protect, updateAccountType);
router.post('/request-email-change', protect, requestEmailChange);
router.post('/verify-email-change', protect, verifyEmailChange);
router.post('/upload-avatar', protect, uploadSingleAvatar, uploadAvatar);
router.post('/upload-media', protect, uploadSingleMedia, uploadMedia);

const parseOAuthState = (rawState, req) => {
  const fallbackOrigin = req ? `${req.protocol}://${req.get('host')}` : (process.env.CLIENT_URL || 'http://localhost:5000');
  if (!rawState) return { origin: fallbackOrigin, mode: 'signin', accountType: '' };
  try {
    const parsed = JSON.parse(rawState);
    return {
      origin: parsed.origin || fallbackOrigin,
      mode: parsed.mode || 'signin',
      accountType: parsed.accountType || '',
    };
  } catch {
    return { origin: rawState || fallbackOrigin, mode: 'signin', accountType: '' };
  }
};

/**
 * 2. Passport.js Google OAuth Routes
 */
router.get('/google', (req, res, next) => {
  const origin = req.query.origin || `${req.protocol}://${req.get('host')}`;
  const mode = req.query.mode === 'signup' ? 'signup' : 'signin';
  const accountType = ['student', 'recruiter', 'admin'].includes(req.query.accountType) ? req.query.accountType : '';
  const state = JSON.stringify({ origin, mode, accountType });
  passport.authenticate('google', {
    scope: ['profile', 'email'],
    session: false,
    state,
    prompt: 'select_account',
  })(req, res, next);
});

router.get('/google/callback', (req, res, next) => {
  const { origin } = parseOAuthState(req.query?.state, req);
  passport.authenticate('google', { session: false }, (err, user, info) => {
    if (err || !user) {
      if (info?.reason === 'already_registered') {
        return res.redirect(`${origin}/signin?error=already_registered`);
      }
      if (info?.reason === 'role_mismatch') {
        return res.redirect(`${origin}/signin?error=role_mismatch&actual=${encodeURIComponent(info.actualRole || '')}`);
      }
      return res.redirect(`${origin}/signin?error=google_failed`);
    }
    req.user = user;
    return passportOAuthSuccess(req, res);
  })(req, res, next);
});

/**
 * 3. Passport.js GitHub OAuth Routes
 */
router.get('/github', (req, res, next) => {
  const origin = req.query.origin || `${req.protocol}://${req.get('host')}`;
  const mode = req.query.mode === 'signup' ? 'signup' : 'signin';
  const accountType = ['student', 'recruiter', 'admin'].includes(req.query.accountType) ? req.query.accountType : '';
  const state = JSON.stringify({ origin, mode, accountType });
  passport.authenticate('github', {
    scope: ['user:email'],
    session: false,
    state,
    prompt: 'select_account',
  })(req, res, next);
});

router.get('/github/callback', (req, res, next) => {
  const { origin } = parseOAuthState(req.query?.state, req);
  passport.authenticate('github', { session: false }, (err, user, info) => {
    if (err || !user) {
      if (info?.reason === 'already_registered') {
        return res.redirect(`${origin}/signin?error=already_registered`);
      }
      if (info?.reason === 'role_mismatch') {
        return res.redirect(`${origin}/signin?error=role_mismatch&actual=${encodeURIComponent(info.actualRole || '')}`);
      }
      return res.redirect(`${origin}/signin?error=github_failed`);
    }
    req.user = user;
    return passportOAuthSuccess(req, res);
  })(req, res, next);
});

/**
 * 4. Direct JSON API OAuth Routes
 */
router.post('/google', googleAuth);
router.post('/github', githubAuth);

export default router;
