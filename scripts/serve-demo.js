'use strict';
// Serves the project folder so the dashboard demo can be opened in a browser:
//   node scripts/serve-demo.js  →  http://localhost:5179/src/renderer/index.html?demo
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 5179;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.map': 'application/json' };

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/') { res.writeHead(302, { Location: '/src/renderer/index.html?demo' }); return res.end(); }
  const file = path.normalize(path.join(ROOT, url));
  if (!file.startsWith(ROOT) || /[\\/]\.|config\.json$/.test(url)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`demo on http://localhost:${PORT}/`));
