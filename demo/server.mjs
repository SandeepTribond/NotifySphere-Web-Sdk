// Tiny static server for the demo. http://localhost counts as a secure context, so push works.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 5180);
const files = {
  '/': ['demo/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['demo/index.html', 'text/html; charset=utf-8'],
  '/config.local.js': ['demo/config.local.js', 'text/javascript'],
  '/notifysphere.mjs': ['dist/notifysphere.mjs', 'text/javascript'],
  '/notifysphere.js': ['dist/notifysphere.js', 'text/javascript'],
  '/notifysphere-sw.js': ['dist/notifysphere-sw.js', 'text/javascript'],
};

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const hit = files[path];
  if (!hit) {
    res.writeHead(404).end('not found');
    return;
  }
  try {
    const body = await readFile(join(root, hit[0]));
    res.writeHead(200, { 'Content-Type': hit[1], 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end(path === '/config.local.js' ? 'copy demo/config.example.js to demo/config.local.js' : 'not found');
  }
}).listen(PORT, 'localhost', () => console.log(`notifySphere web push demo: http://localhost:${PORT}`));
