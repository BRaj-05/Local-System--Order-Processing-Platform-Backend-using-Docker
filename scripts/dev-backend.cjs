const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

function engineReady() {
  return spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    stdio: 'ignore', timeout: 5000
  }).status === 0;
}

if (!engineReady()) {
  console.log('Starting Docker Desktop. Waiting for its Linux engine…');
  const start = spawnSync('docker', ['desktop', 'start'], { stdio: 'inherit', timeout: 60000 });
  if (start.error) console.error(start.error.message);
  const deadline = Date.now() + 120000;
  while (!engineReady()) {
    if (Date.now() >= deadline) {
      console.error('Docker engine is still unavailable. Open Docker Desktop and resolve its startup message, then run npm run dev again.');
      process.exit(1);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  }
}

const root = path.resolve(__dirname, '..');
const services = [
  { name: 'api-gateway', port: '4000' },
  { name: 'order-service', port: '4101' },
  { name: 'notification-service', port: '4102' }
];

for (const service of services) {
  if (!fs.existsSync(path.join(root, 'backend', service.name, 'node_modules'))) {
    console.error(`Install dependencies first with npm ci in backend/${service.name}`);
    process.exit(1);
  }
}

function docker(args) {
  const result = spawnSync('docker', ['compose', '-f', 'docker-compose.yml', '-f', 'compose.local.yml', ...args], {
    cwd: root, stdio: 'inherit'
  });
  if (result.error || result.status !== 0) {
    console.error('Could not start local dependencies. Check that Docker Desktop is running and .env is configured.');
    process.exit(1);
  }
}

// Release the public API port if the full Docker application was previously running.
docker(['stop', 'frontend', 'api-gateway', 'order-service', 'notification-service']);
docker(['up', '-d', '--wait', 'mongo', 'redis', 'rabbitmq', 'mailpit']);

// Probe every port before starting any child. A second launcher must not take down
// an already running backend or start a partial set of services.
const portCheck = spawnSync(process.execPath, ['-e', `
  const net = require('node:net');
  Promise.all([4000, 4101, 4102].map(port => new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => { console.error('Port ' + port + ' is already in use. The backend may already be running. Close its terminal with Ctrl+C before restarting.'); process.exitCode = 1; resolve(); });
    server.listen(port, () => server.close(resolve));
  })));
`], { stdio: 'inherit' });
if (portCheck.error || portCheck.status !== 0) process.exit(1);

const children = services.map(service => spawn(process.execPath, ['src/index.js'], {
  cwd: path.join(root, 'backend', service.name),
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: service.port,
    MONGODB_URI: 'mongodb://127.0.0.1:27017/order-management',
    REDIS_URL: 'redis://127.0.0.1:6379',
    RABBITMQ_URL: 'amqp://app:app@127.0.0.1:5672',
    ORDER_SERVICE_URL: 'http://127.0.0.1:4101',
    CLIENT_ORIGIN: 'http://localhost:3000'
  }
}));

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) {
  child.on('error', error => { console.error(error.message); stop(); });
  child.on('exit', code => {
    if (!stopping) { process.exitCode = code || 1; stop(); }
  });
}
console.log('Local API http://localhost:4000. Start the frontend with npm run dev in frontend, then open http://localhost:3000.');
