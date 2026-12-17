import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonStore } from '../src/store.js';
import { createApp } from '../src/server.js';
import { fetchFollowersAndFollowing } from '../src/instagram.js';

// --- Mock Instagram (same endpoints/shapes as instagram.com api/v1) ---
const igState = {
  followers: [
    { pk: 1, username: 'alice', full_name: 'Alice A' },
    { pk: 2, username: 'bob', full_name: 'Bob B' },
  ],
  following: [{ pk: 1, username: 'alice', full_name: 'Alice A' }],
  rateLimit: false,
};
let seenCookie = '';
let igHits = 0;

const igServer = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  igHits += 1;
  seenCookie = req.headers.cookie ?? '';
  res.setHeader('Content-Type', 'application/json');
  const send = (obj) => res.end(JSON.stringify(obj));
  if (igState.rateLimit) {
    res.statusCode = 429;
    return send({ message: 'rate limited' });
  }
  if (url.pathname === '/api/v1/users/web_profile_info/') {
    return send({ data: { user: { id: '42' } } });
  }
  if (url.pathname === '/api/v1/friendships/42/followers/') {
    return send({ users: igState.followers, next_max_id: null });
  }
  if (url.pathname === '/api/v1/friendships/42/following/') {
    return send({ users: igState.following, next_max_id: null });
  }
  res.statusCode = 404;
  return send({ error: 'not found' });
});

let backendServer;
let base;
let tmpDir;
const pushCalls = [];

before(async () => {
  await new Promise((r) => igServer.listen(0, r));
  const igPort = igServer.address().port;

  tmpDir = await mkdtemp(join(tmpdir(), 'ig-tracker-test-'));
  const store = await new JsonStore(join(tmpDir, 'db.json')).init();
  const { app } = createApp({
    store,
    sendPushImpl: async (token, unfollowers) => {
      pushCalls.push({ token, usernames: unfollowers.map((u) => u.username) });
      return { sent: 1 };
    },
    fetchImpl: (username, sessionId, dsUserId) =>
      fetchFollowersAndFollowing(username, sessionId, dsUserId, {
        baseUrl: `http://127.0.0.1:${igPort}`,
        pageDelayMs: 0,
      }),
    apiKey: '',
  });
  backendServer = app.listen(0);
  await new Promise((r) => backendServer.on('listening', r));
  base = `http://127.0.0.1:${backendServer.address().port}`;
});

after(async () => {
  backendServer?.close();
  igServer.close();
  if (tmpDir) await rm(tmpDir, { recursive: true, force: true });
});

async function json(method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

test('health endpoint', async () => {
  const { status, data } = await json('GET', '/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
});

test('track -> baseline, then unfollower detected + push sent once', async () => {
  const track = await json('POST', '/api/track', {
    deviceId: 'device-test-1234',
    username: 'testuser',
    sessionId: 'test-session-value',
    pushToken: 'ExponentPushToken[test]',
  });
  assert.equal(track.status, 200, JSON.stringify(track.data));
  assert.equal(track.data.report.followersCount, 2);
  assert.equal(track.data.report.hasBaseline, true);
  // Cookie header must actually reach Instagram (reason we use raw http).
  assert.match(seenCookie, /sessionid=test-session-value/);

  // bob unfollows, carol follows
  igState.followers = [
    { pk: 1, username: 'alice', full_name: 'Alice A' },
    { pk: 3, username: 'carol', full_name: 'Carol C' },
  ];
  const check = await json('POST', '/api/check/device-test-1234', {});
  assert.equal(check.status, 200, JSON.stringify(check.data));
  assert.deepEqual(check.data.report.unfollowers.map((u) => u.username), ['bob']);
  assert.deepEqual(check.data.report.newFollowers.map((u) => u.username), ['carol']);
  assert.equal(pushCalls.length, 1);
  assert.deepEqual(pushCalls[0].usernames, ['bob']);

  // Second check with no changes: no duplicate push, no phantom unfollowers.
  const again = await json('POST', '/api/check/device-test-1234', {});
  assert.equal(again.status, 200);
  assert.deepEqual(again.data.report.unfollowers, []);
  assert.equal(pushCalls.length, 1);

  const report = await json('GET', '/api/report/device-test-1234');
  assert.equal(report.data.report.events.length, 1);
  assert.equal(report.data.report.events[0].username, 'bob');
});

test('validation: bad username / missing session rejected, unknown device 404', async () => {
  const badUser = await json('POST', '/api/track', {
    deviceId: 'device-bad-12345',
    username: 'not valid!',
    sessionId: 'abc',
  });
  assert.equal(badUser.status, 400);

  const noSession = await json('POST', '/api/track', {
    deviceId: 'device-bad-67890',
    username: 'someone',
    sessionId: '',
  });
  assert.equal(noSession.status, 400);

  const missing = await json('GET', '/api/report/unknown-device');
  assert.equal(missing.status, 404);
});

test('429 sets rate_limited cooldown and blocks immediate retries without hitting Instagram again', async () => {
  igState.rateLimit = true;
  const before = igHits;
  const track = await json('POST', '/api/track', {
    deviceId: 'device-ratelimit-1',
    username: 'limiteduser',
    sessionId: 'sess-rl',
    pushToken: null,
  });
  assert.equal(track.status, 400, JSON.stringify(track.data));
  assert.equal(track.data.status, 'rate_limited');
  assert.ok(track.data.report.nextRetryAt > Date.now(), 'nextRetryAt must be in the future');
  const hitsAfterFirst = igHits;
  assert.ok(hitsAfterFirst > before, 'first attempt should have reached Instagram');

  igState.rateLimit = false;
  const retry = await json('POST', '/api/check/device-ratelimit-1', {});
  assert.equal(retry.status, 400);
  assert.match(retry.data.error, /rate-limited/i);
  assert.equal(igHits, hitsAfterFirst, 'cooldown retry must not call Instagram');
});
