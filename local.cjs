const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path'),
  handler = require('./api/handler.js');
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return handler(req, res);
  const route = req.url.split('?')[0];
  if (req.method !== 'GET' || !['/', '/index.html', '/utilities.css'].includes(route)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': route === '/utilities.css' ? 'text/css' : 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(
    path.join(__dirname, 'public', route === '/utilities.css' ? 'utilities.css' : 'index.html')
  ).pipe(res);
});
server.listen(Number(process.env.PORT) || 3000, () =>
  console.log('BriefReady listening on port ' + server.address().port +
    ' | fast-analysis-v3 | model=' + (process.env.GEMINI_MODEL || '(not configured)') +
    ' | fallback=' + (process.env.GEMINI_FALLBACK_MODEL || '(disabled)'))
);
