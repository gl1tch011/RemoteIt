'use strict';

const assert = require('assert');
const { test, before, after } = require('node:test');
const { WebSocket } = require('ws');
const { createRelayServer } = require('./server');

let relay;
let port;

function waitMsg(ws) {
  return new Promise((resolve) => {
    ws.once('message', (data) => resolve(JSON.parse(String(data))));
  });
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

before(async () => {
  relay = createRelayServer();
  await new Promise((resolve) => relay.server.listen(0, '127.0.0.1', resolve));
  port = relay.server.address().port;
});

after(async () => {
  for (const ws of relay.wss.clients) ws.terminate();
  await new Promise((resolve) => relay.server.close(resolve));
});

test('health endpoint returns ok', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.ok, true);
});

test('agent registers, client pairs with 6-digit code, and forwards command', async () => {
  const agent = await openWs(`ws://127.0.0.1:${port}/ws/agent`);
  const regP = waitMsg(agent);
  agent.send(JSON.stringify({ type: 'register', code: '482910', hostname: 'TEST-PC', os: 'Linux' }));
  const reg = await regP;
  assert.strictEqual(reg.type, 'registered');
  assert.strictEqual(reg.code, '482910');

  const client = await openWs(`ws://127.0.0.1:${port}/ws/client`);

  // Wrong code fails
  const badP = waitMsg(client);
  client.send(JSON.stringify({ type: 'pair', code: '000000' }));
  const bad = await badP;
  assert.strictEqual(bad.type, 'pair_error');

  // Valid code pairs
  const okP = waitMsg(client);
  client.send(JSON.stringify({ type: 'pair', code: '482 910' }));
  const ok = await okP;
  assert.strictEqual(ok.type, 'paired');
  assert.strictEqual(ok.hostname, 'TEST-PC');

  // Forward command
  const agentCmdP = waitMsg(agent);
  const clientResP = waitMsg(client);
  client.send(JSON.stringify({ type: 'cmd', reqId: 'r1', method: 'POST', path: '/api/volume', body: { action: 'up' } }));
  const cmd = await agentCmdP;
  assert.ok(cmd.reqId && cmd.reqId !== 'r1');
  assert.strictEqual(cmd.path, '/api/volume');
  agent.send(JSON.stringify({ type: 'res', reqId: cmd.reqId, status: 200, data: { volume: 70, muted: false } }));
  const cres = await clientResP;
  assert.strictEqual(cres.reqId, 'r1');
  assert.strictEqual(cres.status, 200);
  assert.strictEqual(cres.data.volume, 70);

  // Rotating code revokes previously paired client
  const kickedP = waitMsg(client);
  const rotatedP = waitMsg(agent);
  agent.send(JSON.stringify({ type: 'regenerate' }));
  const kicked = await kickedP;
  const rotated = await rotatedP;
  assert.strictEqual(kicked.type, 'agent_offline');
  assert.strictEqual(rotated.type, 'registered');
  assert.notStrictEqual(rotated.code, '482910');

  agent.close();
  client.close();
});

test('rating endpoint aggregates breakdown and deduplicates per IP', async () => {
  const r0 = await fetch(`http://127.0.0.1:${port}/api/rating`);
  assert.strictEqual(r0.status, 200);
  const d0 = await r0.json();
  assert.deepStrictEqual(d0, { count: 0, average: 0, breakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, myRating: 0 });

  const bad = await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stars: 6 }),
  });
  assert.strictEqual(bad.status, 400);

  const r1 = await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '1.2.3.4' },
    body: JSON.stringify({ stars: 5 }),
  });
  assert.strictEqual(r1.status, 200);
  const d1 = await r1.json();
  assert.strictEqual(d1.count, 1);
  assert.strictEqual(d1.average, 5);
  assert.strictEqual(d1.breakdown[5], 1);
  assert.strictEqual(d1.myRating, 5);

  const r2 = await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '5.6.7.8' },
    body: JSON.stringify({ stars: 3 }),
  });
  const d2 = await r2.json();
  assert.strictEqual(d2.count, 2);
  assert.strictEqual(d2.average, 4);
  assert.deepStrictEqual(d2.breakdown, { 1: 0, 2: 0, 3: 1, 4: 0, 5: 1 });

  // Updating same IP replaces its previous vote instead of double counting
  const r3 = await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '1.2.3.4' },
    body: JSON.stringify({ stars: 4 }),
  });
  const d3 = await r3.json();
  assert.strictEqual(d3.count, 2);
  assert.strictEqual(d3.average, 3.5);
  assert.deepStrictEqual(d3.breakdown, { 1: 0, 2: 0, 3: 1, 4: 1, 5: 0 });
  assert.strictEqual(d3.myRating, 4);
});

test('trusted device auto-reconnects after agent restart and is revoked on set_trusted clear', async () => {
  const hash = 'a'.repeat(64);
  const agent = await openWs(`ws://127.0.0.1:${port}/ws/agent`);
  const regP = waitMsg(agent);
  agent.send(JSON.stringify({ type: 'register', code: '654321', hostname: 'MY-PC', os: 'Windows', trusted_hash: hash }));
  const reg = await regP;
  assert.strictEqual(reg.type, 'registered');

  const client = await openWs(`ws://127.0.0.1:${port}/ws/client`);
  const badP = waitMsg(client);
  client.send(JSON.stringify({ type: 'pair_trusted', token_hash: 'b'.repeat(64), device: 'Other Phone' }));
  const bad = await badP;
  assert.strictEqual(bad.type, 'pair_error');

  const okP = waitMsg(client);
  client.send(JSON.stringify({ type: 'pair_trusted', token_hash: hash, device: 'My iPhone' }));
  const ok = await okP;
  assert.strictEqual(ok.type, 'paired');
  assert.strictEqual(ok.hostname, 'MY-PC');
  assert.strictEqual(ok.trusted, true);

  agent.send(JSON.stringify({ type: 'set_trusted', trusted_hash: '' }));
  await new Promise((r) => setTimeout(r, 40));

  const client2 = await openWs(`ws://127.0.0.1:${port}/ws/client`);
  const revokedP = waitMsg(client2);
  client2.send(JSON.stringify({ type: 'pair_trusted', token_hash: hash, device: 'My iPhone' }));
  const revoked = await revokedP;
  assert.strictEqual(revoked.type, 'pair_error');

  agent.close();
  client.close();
  client2.close();
});

