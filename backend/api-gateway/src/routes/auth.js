const router = require('express').Router();
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const User = require('../models/User');
const logger = require('../utils/logger');
const requireAuth = require('../middleware/requireAuth');
const { hashPassword, verifyPassword } = require('../utils/passwords');
const limitAttempts = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Try again in 15 minutes.' }
});

function publicUser(user) { return { id: user._id.toString(), email: user.email, role: user.role }; }
function issueToken(user) {
  return jwt.sign({ email: user.email, role: user.role, version: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    subject: user._id.toString(), expiresIn: '2h', issuer: 'order-demo', audience: 'order-dashboard', algorithm: 'HS256'
  });
}
function validEmail(email) { return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254; }

router.post('/register', limitAttempts, async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body?.password;
    if (!validEmail(email) || typeof password !== 'string' || password.length < 12 || password.length > 128) {
      return res.status(400).json({ success: false, error: 'Enter a valid email and a password of 12 to 128 characters' });
    }
    const user = await User.create({ email, passwordHash: await hashPassword(password) });
    return res.status(201).json({ success: true, token: issueToken(user), user: publicUser(user) });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, error: 'An account with this email already exists' });
    logger.error('Registration failed: ' + err.message);
    const unavailable = err.name === 'MongoNetworkError' || err.name === 'MongooseServerSelectionError';
    return res.status(unavailable ? 503 : 500).json({ success: false, error: unavailable ? 'Account service is unavailable' : 'Could not create account' });
  }
});

router.post('/login', limitAttempts, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body?.password;
  if (!validEmail(email) || typeof password !== 'string' || password.length > 128) {
    return res.status(401).json({ success: false, error: 'Email or password is incorrect' });
  }
  try {
    const user = await User.findOne({ email }).select('+passwordHash');
    const correct = user && await verifyPassword(password, user.passwordHash);
    if (!correct) return res.status(401).json({ success: false, error: 'Email or password is incorrect' });
    return res.json({ success: true, token: issueToken(user), user: publicUser(user) });
  } catch (err) {
    logger.error('Login failed: ' + err.message);
    const unavailable = err.name === 'MongoNetworkError' || err.name === 'MongooseServerSelectionError';
    return res.status(unavailable ? 503 : 500).json({ success: false, error: unavailable ? 'Account service is unavailable' : 'Could not sign in' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.user.sub);
    if (!user) return res.status(401).json({ success: false, error: 'Account no longer exists' });
    return res.json({ success: true, user: publicUser(user) });
  } catch { return res.status(500).json({ success: false, error: 'Could not load account' }); }
});

router.post('/logout', requireAuth, async (req, res) => {
  try {
    await User.updateOne({ _id: req.user.sub }, { $inc: { tokenVersion: 1 } });
    req.app.get('io')?.in('user:' + req.user.sub).disconnectSockets(true);
    res.json({ success: true });
  } catch { res.status(503).json({ success: false, error: 'Could not close sessions. Try again.' }); }
});

module.exports = router;
