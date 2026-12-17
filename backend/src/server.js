import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JsonStore } from './store.js';
import { decryptSecret, encryptSecret } from './crypto.js';
import { fetchFollowersAndFollowing, parseSessionInput } from './instagram.js';
import { diffSnapshots } from './diff.js';
import { sendUnfollowPush } from './push.js';

const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function publicReport(user) {
  if (!user) return null;
  const followers = user.followers ?? [];
  const following = user.following ?? [];
  const followerSet = new Set(followers.map((u) => u.username.toLowerCase()));
  return {
    deviceId: user.deviceId,
    username: user.username,
    status: user.status ?? 'ok',
    nextRetryAt: user.nextRetryAt ?? null,
    lastError: user.lastError ?? null,
    lastCheckedAt: user.lastCheckedAt ?? null,
    followersCount: followers.length,
    followingCount: following.length,
    mutualsCount: following.filter((u) => followerSet.has(u.username.toLowerCase())).length,
    unfollowers: user.latestUnfollowers ?? [],
    newFollowers: user.latestNewFollowers ?? [],
    renamedFollowers: user.latestRenamed ?? [],
    notFollowingBack: following.filter((u) => !followerSet.has(u.username.toLowerCase())),
    events: [...(user.events ?? [])].slice(-50).reverse(),
    hasBaseline: Boolean(user.lastCheckedAt),
  };
}

export function createApp({ store, fetchImpl, sendPushImpl, apiKey } = {}) {
  const app = express();
  const fetchIG = fetchImpl ?? fetchFollowersAndFollowing;
  const sendPush = sendPushImpl ?? sendUnfollowPush;
  const key = apiKey ?? process.env.TRACKER_API_KEY ?? '';

  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  // Optional shared-secret gate for mutating endpoints (set TRACKER_API_KEY on the server;
  // the app sends it as x-api-key). /health stays open for Render health checks.
  app.use('/api', (req, res, next) => {
    if (!key || req.method === 'GET') return next();
    if (req.get('x-api-key') === key) return next();
    return res.status(401).json({ error: 'Invalid or missing x-api-key.' });
  });

  const RATE_LIMIT_COOLDOWN_MS = Math.max(1, Number(process.env.RATE_LIMIT_COOLDOWN_HOURS || 6)) * 3600 * 1000;

  async function runCheck(user, { notify = true } = {}) {
    // Instagram 429 backoff: never hammer a rate-limited account. Retrying
    // early only extends the block, so all paths (sweep, manual check,
    // re-register) respect nextRetryAt.
    if (user.status === 'rate_limited' && user.nextRetryAt && Date.now() < user.nextRetryAt) {
      return {
        ok: false,
        status: 'rate_limited',
        error: `Instagram rate-limited this account (429). Next safe retry at ${new Date(user.nextRetryAt).toISOString()}. Please wait — do not reconnect repeatedly.`,
      };
    }
    try {
      const { sessionId, dsUserId } = JSON.parse(decryptSecret(user.sessionEnc) || '{}');
      const { followers, following } = await fetchIG(user.username, sessionId, dsUserId);
      const isBaseline = !user.lastCheckedAt;
      const diff = diffSnapshots(user.followers, user.following, followers, following);
      const freshUnfollowers = isBaseline ? [] : diff.unfollowers;

      user.followers = followers;
      user.following = following;
      user.latestUnfollowers = freshUnfollowers;
      user.latestNewFollowers = isBaseline ? [] : diff.newFollowers;
      user.latestRenamed = isBaseline ? [] : diff.renamedFollowers ?? [];
      user.events = [
        ...(user.events ?? []),
        ...freshUnfollowers.map((u) => ({
          type: 'unfollow',
          username: u.username,
          fullName: u.fullName ?? '',
          detectedAt: Date.now(),
        })),
      ].slice(-500);
      user.lastCheckedAt = Date.now();
      user.status = 'ok';
      user.nextRetryAt = null;
      user.lastError = null;
      await store.saveUser(user);

      if (freshUnfollowers.length > 0 && notify) {
        try {
          await sendPush(user.pushToken, freshUnfollowers);
        } catch (e) {
          console.warn('[push] failed:', e?.message ?? e);
        }
      }
      return { ok: true, isBaseline, freshUnfollowers };
    } catch (e) {
      const msg = e?.message ?? 'Check failed.';
      if (/429|rate-limit/i.test(msg)) {
        user.status = 'rate_limited';
        user.nextRetryAt = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      } else if (/401|403|session/i.test(msg)) {
        user.status = 'session_expired';
        user.nextRetryAt = null;
      } else {
        user.status = 'error';
        user.nextRetryAt = null;
      }
      user.lastError = msg;
      user.lastCheckedAt = user.lastCheckedAt ?? null;
      await store.saveUser(user);
      return { ok: false, error: user.lastError, status: user.status };
    }
  }

  app.get('/health', (req, res) => {
    res.json({ ok: true, users: store.allUsers().length, time: Date.now() });
  });

  app.post('/api/track', async (req, res) => {
    const { deviceId, username, sessionId: sessionInput, pushToken, session } = req.body ?? {};
    const rawSession = session ?? sessionInput;
    if (!deviceId || typeof deviceId !== 'string' || deviceId.length < 8 || deviceId.length > 128) {
      return res.status(400).json({ error: 'deviceId (8-128 chars) is required. The app generates one automatically.' });
    }
    const cleanUsername = String(username ?? '').trim().replace(/^@/, '');
    if (!USERNAME_RE.test(cleanUsername)) {
      return res.status(400).json({ error: 'Enter a valid Instagram username (no spaces).' });
    }
    let parsed;
    try {
      parsed = parseSessionInput(rawSession);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const now = Date.now();
    const existing = store.getUser(deviceId);
    const user = {
      deviceId,
      username: cleanUsername,
      // Never store a password — only the sessionid the user pasted from their own browser login.
      sessionEnc: encryptSecret(JSON.stringify(parsed)),
      pushToken: typeof pushToken === 'string' && pushToken ? pushToken : existing?.pushToken ?? null,
      createdAt: existing?.createdAt ?? now,
      lastCheckedAt: existing?.lastCheckedAt ?? null,
      followers: existing?.followers ?? null,
      following: existing?.following ?? null,
      latestUnfollowers: existing?.latestUnfollowers ?? [],
      latestNewFollowers: existing?.latestNewFollowers ?? [],
      latestRenamed: existing?.latestRenamed ?? [],
      events: existing?.events ?? [],
      // Preserve an active rate-limit cooldown across reconnects so re-tapping
      // Connect cannot hammer Instagram and extend the block.
      status: existing?.status === 'rate_limited' ? 'rate_limited' : 'ok',
      nextRetryAt: existing?.nextRetryAt ?? null,
      lastError: null,
    };
    if (existing && existing.username !== cleanUsername) {
      // Different account on same device: reset baseline so we don't diff across accounts.
      user.followers = null;
      user.following = null;
      user.lastCheckedAt = null;
      user.events = [];
      user.latestUnfollowers = [];
      user.latestNewFollowers = [];
      user.latestRenamed = [];
      user.status = 'ok';
      user.nextRetryAt = null;
    }
    await store.saveUser(user);
    const result = await runCheck(user, { notify: false });
    if (!result.ok) {
      return res.status(400).json({ error: result.error, status: result.status, report: publicReport(store.getUser(deviceId)) });
    }
    return res.json({ ok: true, report: publicReport(store.getUser(deviceId)) });
  });

  app.post('/api/check/:deviceId', async (req, res) => {
    const user = store.getUser(req.params.deviceId);
    if (!user) return res.status(404).json({ error: 'No tracking registration for this device. Connect again in Setup.' });
    const result = await runCheck(user, { notify: true });
    if (!result.ok) {
      return res.status(400).json({ error: result.error, status: result.status, report: publicReport(store.getUser(req.params.deviceId)) });
    }
    return res.json({ ok: true, report: publicReport(store.getUser(req.params.deviceId)) });
  });

  app.get('/api/report/:deviceId', (req, res) => {
    const user = store.getUser(req.params.deviceId);
    if (!user) return res.status(404).json({ error: 'Not registered. Open Setup and tap Connect.' });
    return res.json({ ok: true, report: publicReport(user) });
  });

  app.delete('/api/track/:deviceId', async (req, res) => {
    await store.deleteUser(req.params.deviceId);
    res.json({ ok: true });
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Server error.' });
  });

  return { app, runCheck };
}

async function sweepAll(store, runCheck) {
  for (const user of store.allUsers()) {
    if (user.status === 'session_expired') continue; // wait for the user to reconnect a fresh session
    if (user.status === 'rate_limited' && user.nextRetryAt && Date.now() < user.nextRetryAt) continue; // 429 cooldown
    await runCheck(user, { notify: true });
    await sleep(2000); // space out requests to different accounts
  }
}

export async function start() {
  const here = dirname(fileURLToPath(import.meta.url));
  const dataFile = process.env.DATA_FILE || join(here, '..', 'data', 'db.json');
  const store = await new JsonStore(dataFile).init();
  const { app, runCheck } = createApp({ store });

  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, () => {
    console.log(`[server] listening on :${port} data=${dataFile}`);
  });

  const intervalMinutes = Math.max(5, Number(process.env.POLL_INTERVAL_MINUTES || 30));
  setInterval(() => {
    sweepAll(store, runCheck).catch((e) => console.error('[sweep]', e));
  }, intervalMinutes * 60 * 1000);
  console.log(`[server] polling every ${intervalMinutes} minutes`);

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => server.close(() => process.exit(0)));
  }
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
