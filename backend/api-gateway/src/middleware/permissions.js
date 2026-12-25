const STAFF = ['SUPPORT', 'ADMIN'];
const roles = ['CUSTOMER', ...STAFF];
function allowRoles(...allowed) {
  return (req, res, next) => {
    if (!req.user || !allowed.includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Your role cannot perform this action' });
    }
    next();
  };
}
function scope(user) {
  return STAFF.includes(user.role) ? {} : { userId: user.sub };
}
module.exports = { roles, STAFF, allowRoles, scope };
