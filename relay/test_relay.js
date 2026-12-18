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
