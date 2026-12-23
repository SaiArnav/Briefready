let app;
try {
  app = require('../server/index');
} catch (e) {
  console.error('BriefReady startup error:', e && e.stack || e);
  app = (req, res) => {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: 'startup', message: String(e && e.message || e) }));
  };
}
module.exports = app;
