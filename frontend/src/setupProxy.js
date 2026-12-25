const { createProxyMiddleware } = require('http-proxy-middleware');

module.exports = function setupProxy(app) {
  app.use(createProxyMiddleware(['/api', '/health', '/socket.io'], {
    target: 'http://127.0.0.1:4000',
    changeOrigin: true,
    ws: true
  }));
};
