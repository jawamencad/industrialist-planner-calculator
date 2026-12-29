// Serves the built planner to this computer only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const port = 5190;
const url = `http://localhost:${port}`;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.woff2': 'font/woff2',
};
const openBrowser = () => { if (!process.argv.includes('--no-open')) exec(`start "" "${url}"`); };

const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, url).pathname);
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root + sep)) throw new Error('outside site');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.log('The planner is already running. Opening it.');
    openBrowser();
  } else {
    console.error(error.message);
    process.exitCode = 1;
  }
});
server.listen(port, 'localhost', () => {
  console.log(`Industrialist Planner is running at ${url}`);
  console.log('Keep this window open while you use it. Close it to stop.');
  openBrowser();
});
