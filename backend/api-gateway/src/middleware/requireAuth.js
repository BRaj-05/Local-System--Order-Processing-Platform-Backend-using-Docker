const jwt = require('jsonwebtoken');
const User = require('../models/User');

async function authenticate(token) {
  const claims = jwt.verify(token, process.env.JWT_SECRET, {
    algorithms: ['HS256'], issuer: 'order-demo', audience: 'order-dashboard'
  });
  const account = await User.findById(claims.sub);
  if (!account || (claims.version || 0) !== (account.tokenVersion || 0)) {
    throw Error('Session is no longer active');
  }
  return { sub: account.id, role: account.role, email: account.email, exp: claims.exp };
}

async function requireAuth(req, res, next) {
  const match = (req.get('authorization') || '').match(/^Bearer ([^ ]+)$/i);
  if (!match) return res.status(401).json({ success: false, error: 'Sign in to continue' });
  try {
    req.user = await authenticate(match[1]);
    next();
  } catch (error) {
    const unavailable = error.name === 'MongoNetworkError' || error.name === 'MongooseServerSelectionError';
    res.status(unavailable ? 503 : 401).json({ success: false, error: unavailable
      ? 'Account service is unavailable' : 'Session expired or changed. Sign in again.' });
  }
}
requireAuth.authenticate = authenticate;
module.exports = requireAuth;
