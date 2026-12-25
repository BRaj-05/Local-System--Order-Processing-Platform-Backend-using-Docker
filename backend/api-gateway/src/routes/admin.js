const router = require('express').Router();
const User = require('../models/User');
const mongoose = require('mongoose');
const requireAuth = require('../middleware/requireAuth');
const { roles, allowRoles } = require('../middleware/permissions');
router.use(requireAuth, allowRoles('ADMIN'));

router.get('/users', async (req, res, next) => {
  const page = Number(req.query.page || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    return res.status(400).json({ success: false, error: 'Invalid page' });
  }
  try {
    const [users, total] = await Promise.all([
      User.find().select('email role createdAt roleHistory').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 20).limit(20).lean(),
      User.countDocuments()
    ]);
    res.json({ success: true, users, total, page, pages: Math.ceil(total / 20) });
  } catch (error) { next(error); }
});

router.patch('/users/:id/role', async (req, res, next) => {
  const { role, currentRole } = req.body || {};
  if (!mongoose.isValidObjectId(req.params.id) || !roles.includes(role) || !roles.includes(currentRole)) {
    return res.status(400).json({ success: false, error: 'Invalid account or role' });
  }
  if (currentRole === 'ADMIN') {
    return res.status(409).json({ success: false, error: 'Administrator accounts are protected from role changes' });
  }
  try {
    const user = await User.findOneAndUpdate({ _id: req.params.id, role: currentRole }, {
      $set: { role }, $inc: { tokenVersion: 1 },
      $push: { roleHistory: { $each: [{ at: new Date(), role, actor: req.user.sub }], $slice: -100 } }
    }, { new: true, runValidators: true }).select('email role');
    if (!user) return res.status(409).json({ success: false, error: 'Account changed. Refresh before trying again.' });
    req.app.get('io')?.in('user:' + user.id).disconnectSockets(true);
    res.json({ success: true, user });
  } catch (error) { next(error); }
});
module.exports = router;
