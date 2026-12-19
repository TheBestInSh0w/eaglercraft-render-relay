'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocket, WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const UPSTREAM_WSS_URL = process.env.UPSTREAM_WSS_URL || 'wss://eaglercraft.cc';
const CLIENT_FILE = path.join(__dirname, '26.2.html');
const RELAY_PATH = '/relay';
const MAX_PAYLOAD = 16 * 1024 * 1024;
const MAX_PENDING_BYTES = 32 * 1024 * 1024;

let upstreamUrl;
try {
  upstreamUrl = new URL(UPSTREAM_WSS_URL);
  if (upstreamUrl.protocol !== 'wss:') {
    throw new Error('UPSTREAM_WSS_URL must use wss://');
  }
} catch (err) {
  console.error('Invalid UPSTREAM_WSS_URL:', err.message);
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;

  if (pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, service: 'eaglercraft-wss-bridge', upstream: upstreamUrl.host }));
    return;
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/26.2.html')) {
    fs.createReadStream(CLIENT_FILE)
      .on('error', (err) => {
        console.error('Could not read client HTML:', err);
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Client HTML is missing from the deployment.');
      })
      .pipe(res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache'
      }));
    return;
  }

  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_PAYLOAD,
  perMessageDeflate: false,
  handleProtocols(protocols) {
    // Keep the client's requested subprotocol when one is used.
    return protocols.values().next().value || false;
  }
});

server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname !== RELAY_PATH) {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (client) => {
    wss.emit('connection', client, req);
  });
});

wss.on('connection', (client, req) => {
  const protocols = (req.headers['sec-websocket-protocol'] || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const options = {
    handshakeTimeout: 15000,
    perMessageDeflate: false,
    maxPayload: MAX_PAYLOAD
  };
  // Forward a real browser Origin when present; omit file://'s "null" origin.
  if (req.headers.origin && req.headers.origin !== 'null') {
    options.origin = req.headers.origin;
  }

  let upstream;
  try {
    upstream = new WebSocket(upstreamUrl, protocols.length ? protocols : undefined, options);
  } catch (err) {
    console.error('Could not create upstream WebSocket:', err.message);
    client.close(1011, 'Upstream connection could not be created');
    return;
  }

  let pending = [];
  let pendingBytes = 0;
  let closed = false;

  const closeBoth = (code = 1011, reason = 'Relay connection closed') => {
    if (closed) return;
    closed = true;
    pending = [];
    pendingBytes = 0;
    try { if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) client.close(code, reason); } catch {}
    try { if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.close(code, reason); } catch {}
  };

  upstream.on('open', () => {
    for (const packet of pending) {
      if (upstream.readyState !== WebSocket.OPEN) break;
      upstream.send(packet.data, { binary: packet.isBinary });
    }
    pending = [];
    pendingBytes = 0;
  });

  client.on('message', (data, isBinary) => {
    if (closed) return;
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary }, (err) => {
        if (err) closeBoth(1011, 'Upstream send failed');
      });
      return;
    }
    if (upstream.readyState !== WebSocket.CONNECTING) {
      closeBoth(1011, 'Upstream is unavailable');
      return;
    }
    const bytes = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data);
    pendingBytes += bytes;
    if (pendingBytes > MAX_PENDING_BYTES) {
      closeBoth(1013, 'Upstream is starting too slowly');
      return;
    }
    pending.push({ data, isBinary });
  });

  upstream.on('message', (data, isBinary) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data, { binary: isBinary }, (err) => {
        if (err) closeBoth(1011, 'Client send failed');
      });
    }
  });

  client.on('close', (code, reason) => {
    if (upstream.readyState === WebSocket.OPEN) upstream.close([1000,1001,1002,1003,1007,1008,1009,1010,1011,1012,1013,1014].includes(code) || (code >= 3000 && code <= 4999) ? code : 1000, reason);
    pending = [];
    pendingBytes = 0;
  });
  upstream.on('close', (code, reason) => {
    if (client.readyState === WebSocket.OPEN) client.close([1000,1001,1002,1003,1007,1008,1009,1010,1011,1012,1013,1014].includes(code) || (code >= 3000 && code <= 4999) ? code : 1000, reason);
    pending = [];
    pendingBytes = 0;
    closed = true;
  });
  client.on('error', (err) => console.warn('Client WebSocket error:', err.message));
  upstream.on('error', (err) => {
    console.warn('Upstream WebSocket error:', err.message);
    closeBoth(1011, 'Upstream connection failed');
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server listening on ${PORT}`);
  console.log(`WebSocket bridge: ${RELAY_PATH} -> ${upstreamUrl.href}`);
});

server.on('error', (err) => {
  console.error('HTTP server error:', err);
  process.exitCode = 1;
});
