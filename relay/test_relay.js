'use strict';

const assert = require('assert');
const { test, before, after } = require('node:test');
const { WebSocket } = require('ws');
const { createRelayServer, containsProfanity } = require('./server');

let relay;
let port;
const oneStarAlerts = [];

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
  relay = createRelayServer({
    disableEmailAlerts: true,
    disableGithubFetch: true,
    commentCooldownMs: 0,
    trustProxy: true,
    adminKey: 'test-secret-admin-key',
    onOneStarAlert: (entry) => oneStarAlerts.push(entry),
  });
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

test('profanity filter catches AZ/TR/EN/RU argo and avoids false positives', () => {
  assert.strictEqual(containsProfanity('Çox yaxşı proqramdır, super işləyir!'), false);
  assert.strictEqual(containsProfanity('Great remote control class and assistant'), false);
  assert.strictEqual(containsProfanity('Bağlantı bir az yavaşdı, düzəldin zəhmət olmasa'), false);

  assert.strictEqual(containsProfanity('bu proqram siktir get'), true);
  assert.strictEqual(containsProfanity('f u c k this app'), true);
  assert.strictEqual(containsProfanity('amk ne pisdi'), true);
  assert.strictEqual(containsProfanity('p.e.y.s.e.r'), true);
  assert.strictEqual(containsProfanity('blyat'), true);
  assert.strictEqual(containsProfanity('şərəfsiz'), true);
});

test('comments are public, profanity bans IP, and 1-star reviews trigger owner alert', async () => {
  oneStarAlerts.length = 0;

  // User A posts a clean 5-star review
  const r1 = await fetch(`http://127.0.0.1:${port}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.1' },
    body: JSON.stringify({ author: 'Elvin', stars: 5, text: 'Əla proqramdır, telefonla PC idarə edirəm!' }),
  });
  assert.strictEqual(r1.status, 201);
  const d1 = await r1.json();
  assert.strictEqual(d1.ok, true);
  assert.strictEqual(d1.count, 1);
  assert.strictEqual(d1.comment.author, 'Elvin');
  assert.strictEqual(oneStarAlerts.length, 0);

  // User B sees User A's comment publicly
  const g1 = await fetch(`http://127.0.0.1:${port}/api/comments`, {
    headers: { 'X-Forwarded-For': '10.0.0.2' },
  });
  assert.strictEqual(g1.status, 200);
  const gd1 = await g1.json();
  assert.strictEqual(gd1.banned, false);
  assert.strictEqual(gd1.comments.length, 1);
  assert.strictEqual(gd1.comments[0].author, 'Elvin');

  // User B posts profanity -> banned immediately (403)
  const bad = await fetch(`http://127.0.0.1:${port}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.2' },
    body: JSON.stringify({ author: 'Troll', stars: 1, text: 'bu nedi amk siktir' }),
  });
  assert.strictEqual(bad.status, 403);
  const badData = await bad.json();
  assert.strictEqual(badData.banned, true);
  assert.strictEqual(badData.code, 'PROFANITY_BANNED');
  assert.strictEqual(oneStarAlerts.length, 0); // banned comment must NOT be published or emailed

  // User B tries a clean comment afterwards -> still banned
  const retry = await fetch(`http://127.0.0.1:${port}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.2' },
    body: JSON.stringify({ author: 'Troll', stars: 5, text: 'Sorry, nice app!' }),
  });
  assert.strictEqual(retry.status, 403);
  const retryData = await retry.json();
  assert.strictEqual(retryData.banned, true);

  // GET /api/comments shows banned: true for User B, false for User C
  const gB = await (await fetch(`http://127.0.0.1:${port}/api/comments`, { headers: { 'X-Forwarded-For': '10.0.0.2' } })).json();
  assert.strictEqual(gB.banned, true);
  assert.strictEqual(gB.comments.length, 1);

  // User C posts a clean 1-star review -> published AND triggers 1-star email alert
  const rOne = await fetch(`http://127.0.0.1:${port}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.3' },
    body: JSON.stringify({ author: 'Nigar', stars: 1, text: 'Windows 11-də qoşulmada gecikmə var.' }),
  });
  assert.strictEqual(rOne.status, 201);
  assert.strictEqual(oneStarAlerts.length, 1);
  assert.strictEqual(oneStarAlerts[0].source, 'comment');
  assert.strictEqual(oneStarAlerts[0].author, 'Nigar');
  assert.strictEqual(oneStarAlerts[0].stars, 1);

  // User D submits a 1-star quick rating via /api/rating -> triggers 1-star email alert
  const rRate = await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.4' },
    body: JSON.stringify({ stars: 1 }),
  });
  assert.strictEqual(rRate.status, 200);
  assert.strictEqual(oneStarAlerts.length, 2);
  assert.strictEqual(oneStarAlerts[1].source, 'rating');
});

test('admin panel requires key and can delete comments and unban IPs', async () => {
  // Missing / wrong key -> 401
  const unauth = await fetch(`http://127.0.0.1:${port}/api/admin/comments`);
  assert.strictEqual(unauth.status, 401);

  const wrong = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
    headers: { 'X-Admin-Key': 'wrong-key' },
  });
  assert.strictEqual(wrong.status, 401);

  // Authorized -> lists comments & bans from previous test
  const ok = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
    headers: { 'X-Admin-Key': 'test-secret-admin-key' },
  });
  assert.strictEqual(ok.status, 200);
  const data = await ok.json();
  assert.strictEqual(data.ok, true);
  assert.ok(data.comments.length >= 1);
  assert.ok(data.bans.length >= 1);

  // Delete a comment
  const targetId = data.comments[0].id;
  const delC = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'test-secret-admin-key' },
    body: JSON.stringify({ id: targetId }),
  });
  assert.strictEqual(delC.status, 200);
  const delCData = await delC.json();
  assert.strictEqual(delCData.deleted, 1);
  assert.strictEqual(delCData.comments.some((c) => c.id === targetId), false);

  // Unban an IP
  const targetHash = data.bans[0].ipHash;
  const delB = await fetch(`http://127.0.0.1:${port}/api/admin/bans`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'test-secret-admin-key' },
    body: JSON.stringify({ ipHash: targetHash }),
  });
  assert.strictEqual(delB.status, 200);
  const delBData = await delB.json();
  assert.strictEqual(delBData.unbanned, true);
  assert.strictEqual(delBData.bans.some((b) => b.ipHash === targetHash), false);
});

test('security hardening: CSP header, admin rate-limit & CORS, 1-star toggle dedup, reclaimToken', async () => {
  // 1. CSP header present
  const h = await fetch(`http://127.0.0.1:${port}/health`);
  assert.ok(h.headers.get('content-security-policy'));

  // 2. Admin CORS rejects arbitrary origins, allows official origin
  const badOrigin = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
    headers: { Origin: 'https://evil.example', 'X-Admin-Key': 'test-secret-admin-key' },
  });
  assert.strictEqual(badOrigin.headers.get('access-control-allow-origin'), null);

  const okOrigin = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
    headers: { Origin: 'https://remoteit.app', 'X-Admin-Key': 'test-secret-admin-key' },
  });
  assert.strictEqual(okOrigin.headers.get('access-control-allow-origin'), 'https://remoteit.app');

  // 3. Admin brute-force rate-limit (5 wrong attempts -> 429 on 6th)
  for (let i = 0; i < 5; i += 1) {
    const r = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
      headers: { 'X-Forwarded-For': '99.99.99.1', 'X-Admin-Key': 'bad' },
    });
    assert.strictEqual(r.status, 401);
  }
  const blocked = await fetch(`http://127.0.0.1:${port}/api/admin/comments`, {
    headers: { 'X-Forwarded-For': '99.99.99.1', 'X-Admin-Key': 'test-secret-admin-key' },
  });
  assert.strictEqual(blocked.status, 429);

  // 4. 1-star toggle spam from same IP only alerts once
  const beforeAlerts = oneStarAlerts.length;
  await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '88.88.88.1' },
    body: JSON.stringify({ stars: 1 }),
  });
  await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '88.88.88.1' },
    body: JSON.stringify({ stars: 5 }),
  });
  await fetch(`http://127.0.0.1:${port}/api/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '88.88.88.1' },
    body: JSON.stringify({ stars: 1 }),
  });
  assert.strictEqual(oneStarAlerts.length, beforeAlerts + 1);

  // 5. Active agent code cannot be hijacked without reclaimToken
  const a1 = await openWs(`ws://127.0.0.1:${port}/ws/agent`);
  const reg1P = waitMsg(a1);
  a1.send(JSON.stringify({ type: 'register', code: '777123', hostname: 'SHARED-PC' }));
  const reg1 = await reg1P;
  assert.strictEqual(reg1.code, '777123');
  assert.ok(reg1.reclaimToken);

  const intruder = await openWs(`ws://127.0.0.1:${port}/ws/agent`);
  const reg2P = waitMsg(intruder);
  intruder.send(JSON.stringify({ type: 'register', code: '777123', hostname: 'SHARED-PC' }));
  const reg2 = await reg2P;
  assert.notStrictEqual(reg2.code, '777123');

  // Legitimate reconnect WITH reclaimToken succeeds
  const a1Re = await openWs(`ws://127.0.0.1:${port}/ws/agent`);
  const reg3P = waitMsg(a1Re);
  a1Re.send(JSON.stringify({ type: 'register', code: '777123', hostname: 'SHARED-PC', reclaimToken: reg1.reclaimToken }));
  const reg3 = await reg3P;
  assert.strictEqual(reg3.code, '777123');

  a1.close();
  intruder.close();
  a1Re.close();
});

test('admin stats tracks live PCs, sessions, and download clicks', async () => {
  // Unauthorized rejected
  const unauth = await fetch(`http://127.0.0.1:${port}/api/admin/stats`);
  assert.strictEqual(unauth.status, 401);

  // Track download clicks (rate-limited per IP)
  const dl1 = await fetch(`http://127.0.0.1:${port}/api/track/download`, {
    method: 'POST',
    headers: { 'X-Forwarded-For': '99.1.1.1' },
  });
  assert.strictEqual(dl1.status, 200);
  const dl1Body = await dl1.json();
  assert.strictEqual(dl1Body.counted, true);

  const dl2 = await fetch(`http://127.0.0.1:${port}/api/track/download`, {
    method: 'POST',
    headers: { 'X-Forwarded-For': '99.1.1.1' },
  });
  assert.strictEqual((await dl2.json()).counted, false);

  // Connect live PC + phone session
  const pc = await openWs(`ws://127.0.0.1:${port}/ws/agent`);
  const regP = waitMsg(pc);
  pc.send(JSON.stringify({ type: 'register', hostname: 'STATS-PC', os: 'Windows', version: '1.3.1' }));
  const reg = await regP;

  const phone = await openWs(`ws://127.0.0.1:${port}/ws/client`);
  const pairP = waitMsg(phone);
  phone.send(JSON.stringify({ type: 'pair', code: reg.code, device: 'iPhone' }));
  await pairP;

  const res = await fetch(`http://127.0.0.1:${port}/api/admin/stats`, {
    headers: { 'X-Admin-Key': 'test-secret-admin-key' },
  });
  assert.strictEqual(res.status, 200);
  const stats = await res.json();
  assert.strictEqual(stats.ok, true);
  assert.ok(stats.live.onlinePcs >= 1);
  assert.ok(stats.live.onlinePhones >= 1);
  assert.ok(stats.live.agents.some((a) => a.hostname === 'STATS-PC' && a.phones === 1));
  assert.ok(stats.users.uniquePcs >= 1);
  assert.ok(stats.users.totalSessions >= 1);
  assert.ok(stats.users.siteDownloadClicks >= 1);
  assert.strictEqual(stats.users.daily.length, 7);

  phone.close();
  pc.close();
});





