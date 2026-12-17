import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

/**
 * Server-side Instagram fetch using a user-supplied sessionid cookie.
 * Uses raw Node http/https (not fetch) so the Cookie header is sent exactly
 * as set — the web fetch spec treats Cookie as a forbidden header.
 *
 * Against Instagram ToS; datacenter IPs (Render etc.) are challenged more
 * often than a phone IP. Sessions expire and must be refreshed by the user.
 */

const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseSessionInput(input) {
  const text = String(input ?? '').trim();
  const sid = text.match(/sessionid=([^;\s]+)/)?.[1] ?? (text.includes(';') || !text ? null : text);
  const ds = text.match(/ds_user_id=([^;\s]+)/)?.[1] ?? null;
  if (!sid) throw new Error('No sessionid found. Paste just the sessionid value, or the full cookie string.');
  return { sessionId: sid, dsUserId: ds };
}

function httpJson(urlString, headers) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const lib = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = lib(
      {
        method: 'GET',
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        headers,
        timeout: 30000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Instagram request timed out.')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchJson(url, sessionId, dsUserId) {
  const cookie = dsUserId ? `sessionid=${sessionId}; ds_user_id=${dsUserId}` : `sessionid=${sessionId}`;
  const { status, body } = await httpJson(url, {
    Cookie: cookie,
    'User-Agent': UA,
    'X-IG-App-ID': '936619743392459',
    Accept: 'application/json',
  });
  if (status === 401 || status === 403) {
    throw new Error(
      'Instagram rejected the session (401/403). It has expired or Instagram blocked this server. Log in again on instagram.com and re-connect a fresh sessionid. Do not retry repeatedly.',
    );
  }
  if (status === 429) {
    throw new Error('Instagram rate-limited this account (429). Wait at least a few hours before the next check.');
  }
  if (status < 200 || status >= 300) throw new Error(`Instagram request failed (${status}).`);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('Instagram returned a non-JSON response (possible login/checkpoint page).');
  }
}

export async function resolveUserId(username, sessionId, dsUserId, baseUrl) {
  const clean = String(username).trim().replace(/^@/, '');
  const data = await fetchJson(
    `${baseUrl}/api/v1/users/web_profile_info/?username=${encodeURIComponent(clean)}`,
    sessionId,
    dsUserId,
  );
  const id = data?.data?.user?.id;
  if (!id) throw new Error('Could not find that username. Check spelling and that the account is public or you follow it.');
  return String(id);
}

async function fetchAllPages(kind, userId, sessionId, dsUserId, baseUrl, pageDelayMs, maxPages) {
  const out = [];
  let maxId = null;
  for (let page = 0; page < maxPages; page += 1) {
    const url =
      `${baseUrl}/api/v1/friendships/${userId}/${kind}/?count=100` +
      (maxId ? `&max_id=${encodeURIComponent(maxId)}` : '');
    const data = await fetchJson(url, sessionId, dsUserId);
    for (const u of data.users ?? []) {
      out.push({
        id: String(u.pk ?? u.id ?? u.username),
        username: String(u.username ?? ''),
        fullName: String(u.full_name ?? ''),
        profilePicUrl: u.profile_pic_url ?? null,
        isPrivate: Boolean(u.is_private),
        isVerified: Boolean(u.is_verified),
      });
    }
    maxId = data.next_max_id ?? null;
    if (!maxId) break;
    if (pageDelayMs > 0) await sleep(pageDelayMs);
  }
  return out.filter((u) => u.username);
}

export async function fetchFollowersAndFollowing(username, sessionId, dsUserId, opts = {}) {
  const baseUrl = String(opts.baseUrl || process.env.INSTAGRAM_API_BASE || 'https://www.instagram.com').replace(/\/$/, '');
  const pageDelayMs = opts.pageDelayMs ?? 800;
  const maxPages = opts.maxPages ?? 100;
  const userId = await resolveUserId(username, sessionId, dsUserId, baseUrl);
  const followers = await fetchAllPages('followers', userId, sessionId, dsUserId, baseUrl, pageDelayMs, maxPages);
  const following = await fetchAllPages('following', userId, sessionId, dsUserId, baseUrl, pageDelayMs, maxPages);
  return { followers, following };
}
