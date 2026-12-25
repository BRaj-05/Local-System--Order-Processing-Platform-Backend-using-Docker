const path = require('node:path');
const mongoose = require('../backend/api-gateway/node_modules/mongoose');
require('../backend/api-gateway/node_modules/dotenv').config({ path: path.resolve(__dirname, '../.env') });
const User = require('../backend/api-gateway/src/models/User');

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw Error('Usage: node scripts/bootstrap-admin.cjs your-registered-email');
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/order-management');
  if (await User.exists({ role: 'ADMIN' })) throw Error('An administrator already exists. Use the account-management page.');
  const user = await User.findOneAndUpdate({ email }, {
    $set: { role: 'ADMIN' }, $inc: { tokenVersion: 1 },
    $push: { roleHistory: { at: new Date(), role: 'ADMIN', actor: 'bootstrap-cli' } }
  }, { new: true });
  if (!user) throw Error('Register this email in the application first');
  console.log('Administrator assigned. Sign in again to open the operations workspace.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
