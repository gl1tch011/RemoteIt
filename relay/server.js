'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = path.join(__dirname, 'public');
const FALLBACK_WEB_DIR = path.resolve(__dirname, '..', 'web');
const STATIC_DIR = fs.existsSync(PUBLIC_DIR) ? PUBLIC_DIR : FALLBACK_WEB_DIR;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function formatCode(code) {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

function generateCode(existingMap) {
  for (let i = 0; i < 50; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!existingMap.has(code)) return code;
  }
  return String(crypto.randomInt(100000, 1000000));
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function createRelayServer() {
  // code -> { ws, hostname, os, version, clients: Set<ws> }
  const agentsByCode = new Map();
  // ip -> { count, resetAt } for failed pairing rate limiting
  const failByIp = new Map();
  const MAX_FAILS = 15;
  const WINDOW_MS = 60_000;

  function isRateLimited(ip) {
    const entry = failByIp.get(ip);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
      failByIp.delete(ip);
      return false;
    }
    return entry.count >= MAX_FAILS;
  }

  function recordFail(ip) {
    const now = Date.now();
    const entry = failByIp.get(ip);
    if (!entry || now > entry.resetAt) {
      failByIp.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (urlPath === '/health' || urlPath === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'RemoteIt WAN Relay',
          version: '1.0.0',
          online_agents: agentsByCode.size,
        })
      );
      return;
    }

    // Serve static web UI (also handles /web/ prefix for consistency)
    let rel = urlPath.replace(/^\/web(?=\/|$)/, '') || '/';
    if (rel === '/') rel = '/index.html';
    const filePath = path.normalize(path.join(STATIC_DIR, rel));
    if (!filePath.startsWith(STATIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        if (rel !== '/index.html' && !path.extname(rel)) {
          fs.readFile(path.join(STATIC_DIR, 'index.html'), (err2, html) => {
            if (err2) {
              res.writeHead(404);
              res.end('Not found');
              return;
            }
            res.writeHead(200, { 'Content-Type': MIME['.html'] });
            res.end(html);
          });
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (ext === '.html' || ext === '.js' || ext === '.css') {
        headers['Cache-Control'] = 'no-cache, must-revalidate';
      }
      res.writeHead(200, headers);
      res.end(content);
    });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 8 * 1024 * 1024,
    perMessageDeflate: false,
  });

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws/agent' && urlPath !== '/ws/client') {
      socket.destroy();
      return;
    }
    if (typeof socket.setNoDelay === 'function') socket.setNoDelay(true);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws._role = urlPath === '/ws/agent' ? 'agent' : 'client';
      ws._ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
      ws._alive = true;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    ws.on('pong', () => {
      ws._alive = true;
    });

    if (ws._role === 'agent') {
      handleAgent(ws);
    } else {
      handleClient(ws);
    }
  });

  function handleAgent(ws) {
    let currentCode = null;
    // reqId -> clientWs
    const pending = new Map();

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        safeSend(ws, { type: 'error', detail: 'Invalid JSON' });
        return;
      }

      if (msg.type === 'register') {
        if (currentCode && agentsByCode.get(currentCode)?.ws === ws) {
          agentsByCode.delete(currentCode);
        }
        const requested = String(msg.code || '').replace(/\D/g, '').slice(0, 6);
        const existing = requested.length === 6 ? agentsByCode.get(requested) : null;
        const canReclaim = !existing || existing.ws.readyState !== WebSocket.OPEN || !existing.ws._alive;
        if (existing && canReclaim) {
          try { existing.ws.terminate(); } catch {}
          agentsByCode.delete(requested);
        }
        const code = requested.length === 6 && canReclaim
          ? requested
          : generateCode(agentsByCode);
        currentCode = code;
        agentsByCode.set(code, {
          ws,
          hostname: String(msg.hostname || 'PC').slice(0, 64),
          os: String(msg.os || 'Unknown').slice(0, 32),
          version: String(msg.version || '0.1.0').slice(0, 16),
          clients: new Set(),
          pending,
        });
        safeSend(ws, { type: 'registered', code, formatted: formatCode(code) });
      } else if (msg.type === 'regenerate') {
        const record = currentCode ? agentsByCode.get(currentCode) : null;
        const newCode = generateCode(agentsByCode);
        if (currentCode && agentsByCode.get(currentCode)?.ws === ws) {
          agentsByCode.delete(currentCode);
        }
        currentCode = newCode;
        if (record) {
          agentsByCode.set(newCode, record);
          for (const client of record.clients) {
            safeSend(client, { type: 'code_rotated', code: newCode, formatted: formatCode(newCode) });
          }
        }
        safeSend(ws, { type: 'registered', code: newCode, formatted: formatCode(newCode) });
      } else if (msg.type === 'res' && msg.reqId) {
        const client = pending.get(msg.reqId);
        if (client) {
          pending.delete(msg.reqId);
          safeSend(client, {
            type: 'res',
            reqId: msg.reqId,
            status: Number(msg.status || 200),
            data: msg.data ?? {},
          });
        }
      } else if (msg.type === 'ping') {
        safeSend(ws, { type: 'pong' });
      }
    });

    ws.on('close', () => {
      if (currentCode && agentsByCode.get(currentCode)?.ws === ws) {
        const record = agentsByCode.get(currentCode);
        agentsByCode.delete(currentCode);
        for (const client of record.clients) {
          client._pairedAgent = null;
          safeSend(client, { type: 'agent_offline', detail: 'Computer disconnected' });
        }
      }
      for (const [reqId, client] of pending.entries()) {
        safeSend(client, { type: 'res', reqId, status: 503, data: { detail: 'Computer disconnected' } });
      }
      pending.clear();
    });
  }

  function handleClient(ws) {
    ws._pairedAgent = null;

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        safeSend(ws, { type: 'error', detail: 'Invalid JSON' });
        return;
      }

      if (msg.type === 'pair') {
        if (isRateLimited(ws._ip)) {
          safeSend(ws, { type: 'pair_error', status: 429, detail: 'Too many failed attempts. Wait a minute.' });
          return;
        }
        const code = String(msg.code || '').replace(/\D/g, '').slice(0, 6);
        const agent = agentsByCode.get(code);
        if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
          recordFail(ws._ip);
          safeSend(ws, { type: 'pair_error', status: 404, detail: 'No online PC found with that pairing code' });
          return;
        }
        if (ws._pairedAgent && ws._pairedAgent !== agent) {
          ws._pairedAgent.clients.delete(ws);
        }
        ws._pairedAgent = agent;
        agent.clients.add(ws);
        failByIp.delete(ws._ip);
        safeSend(ws, {
          type: 'paired',
          hostname: agent.hostname,
          os: agent.os,
          version: agent.version,
        });
      } else if (msg.type === 'unpair') {
        if (ws._pairedAgent) {
          ws._pairedAgent.clients.delete(ws);
          ws._pairedAgent = null;
        }
        safeSend(ws, { type: 'unpaired' });
      } else if (msg.type === 'cmd') {
        const reqId = String(msg.reqId || crypto.randomUUID());
        const agent = ws._pairedAgent;
        if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
          safeSend(ws, { type: 'res', reqId, status: 503, data: { detail: 'Not paired or PC is offline' } });
          return;
        }
        agent.pending.set(reqId, ws);
        safeSend(agent.ws, {
          type: 'cmd',
          reqId,
          method: String(msg.method || 'GET').toUpperCase(),
          path: String(msg.path || '/api/status'),
          body: msg.body,
        });
        setTimeout(() => {
          if (agent.pending.get(reqId) === ws) {
            agent.pending.delete(reqId);
            safeSend(ws, { type: 'res', reqId, status: 504, data: { detail: 'PC did not respond in time' } });
          }
        }, 15_000).unref();
      } else if (msg.type === 'ping') {
        safeSend(ws, { type: 'pong' });
      }
    });

    ws.on('close', () => {
      if (ws._pairedAgent) {
        ws._pairedAgent.clients.delete(ws);
        ws._pairedAgent = null;
      }
    });
  }

  // Heartbeat keeps Cloud Run WebSockets alive and cleans dead peers
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws._alive) {
        ws.terminate();
        continue;
      }
      ws._alive = false;
      ws.ping();
    }
  }, 25_000);
  heartbeat.unref();

  server.on('close', () => clearInterval(heartbeat));

  return { server, wss, agentsByCode };
}

if (require.main === module) {
  const { server } = createRelayServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`RemoteIt WAN Relay listening on 0.0.0.0:${PORT} (static: ${STATIC_DIR})`);
  });
}

module.exports = { createRelayServer };
