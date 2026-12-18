import http from 'node:http';
import { PORT } from './src/config/env.js';
import { seedDatabase } from './src/db/index.js';
import { isRateLimited, sendJson, serveStatic } from './src/http/helpers.js';
import { handleApiRoute } from './src/routes/ticketing.js';

seedDatabase();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const clientIp = req.socket.remoteAddress || 'local';

  if (pathname.startsWith('/api/') && isRateLimited(`${clientIp}:${pathname}`)) {
    return sendJson(res, 429, { error: 'Too many requests. Please slow down and try again.' });
  }

  const handled = await handleApiRoute(req, res, url, pathname);
  if (handled !== false) return;

  if (serveStatic(res, pathname)) return;

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`G-13 Event Ticketing running at http://localhost:${PORT}`);
});