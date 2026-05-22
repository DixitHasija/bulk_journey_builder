/**
 * Studmuffin: static UI + Engage proxy (sets Cookie header — browsers cannot set Cookie on cross-origin fetch).
 * Template Search (sr-engage-apiv2) still goes direct from the browser.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT) || 3847;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_ENGAGE_BASE = 'https://engage-360.shiprocket.in';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(filePath, res) {
  const ext = path.extname(filePath);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

function jsonResponse(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function buildQueryString(query) {
  if (!query || typeof query !== 'object') return '';
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, val]) => {
    if (Array.isArray(val)) val.forEach((v) => params.append(key, String(v)));
    else if (val != null) params.set(key, String(val));
  });
  const s = params.toString();
  return s ? `?${s}` : '';
}

async function handleEngageProxy(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    jsonResponse(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  const cookie = String(payload.cookie || '').trim();
  if (!cookie) {
    jsonResponse(res, 400, { error: 'Missing cookie (Org cookies textarea)' });
    return;
  }

  const baseUrl = String(payload.baseUrl || DEFAULT_ENGAGE_BASE).replace(/\/$/, '');
  const apiPath = String(payload.path || '');
  if (!apiPath.startsWith('/')) {
    jsonResponse(res, 400, { error: 'Invalid path' });
    return;
  }

  const method = String(payload.method || 'GET').toUpperCase();
  const targetUrl = `${baseUrl}${apiPath}${buildQueryString(payload.query)}`;
  const headers = {
    Accept: 'application/json, text/plain, */*',
    Cookie: cookie,
  };

  const init = { method, headers };
  if (payload.body != null && method !== 'GET' && method !== 'HEAD') {
    init.headers['Content-Type'] = 'application/json;charset=UTF-8';
    init.body = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const text = await upstream.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    jsonResponse(res, upstream.status, {
      ok: upstream.ok,
      status: upstream.status,
      data,
      message: upstream.ok ? '' : upstream.statusText,
    });
  } catch (err) {
    jsonResponse(res, 502, { ok: false, status: 502, error: err.message || String(err) });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/api/engage-proxy' && req.method === 'POST') {
    await handleEngageProxy(req, res);
    return;
  }

  let filePath = path.join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (fs.existsSync(filePath)) {
    serveStatic(filePath, res);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`Studmuffin UI: http://localhost:${PORT}`);
  console.log('Engage rule/templates → POST /api/engage-proxy (Cookie header forwarded).');
  console.log('Template Search → browser direct to sr-engage-apiv2.');
});
