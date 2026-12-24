import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { Strategy as GitHubStrategy } from 'passport-github2';
import User from '../models/User.js';

const getStateParams = (rawState) => {
  if (!rawState) return { mode: 'signin', accountType: '' };
  try {
    const parsed = JSON.parse(rawState);
    return {
      mode: parsed?.mode === 'signup' ? 'signup' : 'signin',
      accountType: ['student', 'recruiter', 'admin'].includes(parsed?.accountType) ? parsed.accountType : '',
    };
  } catch {
    return { mode: 'signin', accountType: '' };
  }
};

const findOAuthUser = async ({ providerField, providerId, email, requestedAccountType }) => {
  const identityFilter = { $or: [{ [providerField]: providerId }, { email }] };
  if (requestedAccountType === 'admin') {
    return User.findOne({
      $and: [identityFilter, { $or: [{ accountType: 'admin' }, { role: 'admin' }] }],
    }).select(`+${providerField}`);
  }
  if (requestedAccountType === 'student' || requestedAccountType === 'recruiter') {
    const exactMatch = await User.findOne({
      $and: [identityFilter, { accountType: requestedAccountType }],
    }).select(`+${providerField}`);
    if (exactMatch) return exactMatch;

    // Upgrade legacy unselected-role OAuth account if present
    return User.findOne({
      $and: [identityFilter, { roleSelected: false }],
    }).select(`+${providerField}`);
  }
  return User.findOne(identityFilter).select(`+${providerField}`);
};

export const configurePassport = () => {
  // 1. Google OAuth20 Passport Strategy
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID || 'YOUR_GOOGLE_CLIENT_ID',
        clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_GOOGLE_CLIENT_SECRET',
        callbackURL: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/auth/google/callback',
        passReqToCallback: true,
      },
      async (req, accessToken, refreshToken, profile, done) => {
        try {
          const { mode, accountType: requestedAccountType } = getStateParams(req.query?.state);
          const googleId = profile.id;
          const email = profile.emails?.[0]?.value;
          const name = profile.displayName || 'Google User';
          const avatar = profile.photos?.[0]?.value || '';

          if (!email) {
            return done(new Error('No email address provided by Google OAuth'), null);
          }

          let user = await findOAuthUser({
            providerField: 'googleId',
            providerId: googleId,
            email,
            requestedAccountType,
          });

          if (user) {
            if (mode === 'signup') {
              return done(null, false, { reason: 'already_registered' });
            }
            if (!user.roleSelected && ['student', 'recruiter'].includes(requestedAccountType)) {
              user.accountType = requestedAccountType;
              user.roleSelected = true;
            }
            if (!user.googleId) {
              user.googleId = googleId;
            }
            if (avatar && !user.avatar) {
              user.avatar = avatar;
            }
            user.isOAuthUser = true;
            user.alreadyRegistered = true;
            await user.save();
          } else {
            if (requestedAccountType === 'admin') {
              return done(null, false, { reason: 'role_mismatch', actualRole: 'student' });
            }
            const isFirstUser = (await User.countDocuments({})) === 0;
            const chosenType = ['student', 'recruiter'].includes(requestedAccountType) ? requestedAccountType : 'student';
            user = await User.create({
              name,
              email,
              googleId,
              avatar,
              accountType: isFirstUser ? 'admin' : chosenType,
              role: isFirstUser ? 'admin' : 'user',
              roleSelected: isFirstUser || Boolean(requestedAccountType),
              isOAuthUser: true,
              alreadyRegistered: true,
            });
          }

          return done(null, user);
        } catch (error) {
          console.error('Passport Google Strategy Error:', error);
          return done(error, null);
        }
      }
    )
  );

  // 2. GitHub OAuth Passport Strategy
  passport.use(
    new GitHubStrategy(
      {
        clientID: process.env.GITHUB_CLIENT_ID || 'YOUR_GITHUB_CLIENT_ID',
        clientSecret: process.env.GITHUB_CLIENT_SECRET || 'YOUR_GITHUB_CLIENT_SECRET',
        callbackURL: process.env.GITHUB_CALLBACK_URL || 'http://localhost:5000/api/auth/github/callback',
        passReqToCallback: true,
      },
      async (req, accessToken, refreshToken, profile, done) => {
        try {
          const { mode, accountType: requestedAccountType } = getStateParams(req.query?.state);
          const githubId = profile.id;
          let email = profile.emails?.[0]?.value;

          // Attempt to fetch real verified primary email from GitHub API if private or noreply
          if (!email || email.includes('noreply.github.com')) {
            try {
              const emailsRes = await fetch('https://api.github.com/user/emails', {
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'User-Agent': 'Project-Vault-v2',
                },
              });
              if (emailsRes.ok) {
                const emailsList = await emailsRes.json();
                if (Array.isArray(emailsList) && emailsList.length > 0) {
                  const verifiedPrimary = emailsList.find((e) => e.primary && e.verified);
                  const anyVerified = emailsList.find((e) => e.verified && !e.email.includes('noreply'));
                  const bestEmail = verifiedPrimary?.email || anyVerified?.email;
                  if (bestEmail) {
                    email = bestEmail;
                  }
                }
              }
            } catch (err) {
              console.warn('Could not fetch emails from GitHub user/emails:', err.message);
            }
          }

          if (!email) {
            email = `${profile.username || githubId}@users.noreply.github.com`;
          }

          const name = profile.displayName || profile.username || 'GitHub Developer';
          const avatar = profile.photos?.[0]?.value || profile._json?.avatar_url || '';

          let user = await findOAuthUser({
            providerField: 'githubId',
            providerId: githubId,
            email,
            requestedAccountType,
          });

          if (user) {
            if (mode === 'signup') {
              return done(null, false, { reason: 'already_registered' });
            }
            if (!user.roleSelected && ['student', 'recruiter'].includes(requestedAccountType)) {
              user.accountType = requestedAccountType;
              user.roleSelected = true;
            }
            if (!user.githubId) {
              user.githubId = githubId;
            }
            if (avatar && !user.avatar) {
              user.avatar = avatar;
            }
            user.isOAuthUser = true;
            user.alreadyRegistered = true;
            await user.save();
          } else {
            if (requestedAccountType === 'admin') {
              return done(null, false, { reason: 'role_mismatch', actualRole: 'student' });
            }
            const isFirstUser = (await User.countDocuments({})) === 0;
            const chosenType = ['student', 'recruiter'].includes(requestedAccountType) ? requestedAccountType : 'student';
            user = await User.create({
              name,
              email,
              githubId,
              avatar,
              accountType: isFirstUser ? 'admin' : chosenType,
              role: isFirstUser ? 'admin' : 'user',
              roleSelected: isFirstUser || Boolean(requestedAccountType),
              isOAuthUser: true,
              alreadyRegistered: true,
            });
          }

          return done(null, user);
        } catch (error) {
          console.error('Passport GitHub Strategy Error:', error);
          return done(error, null);
        }
      }
    )
  );
};

export default passport;
