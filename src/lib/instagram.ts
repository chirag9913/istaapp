import type { IGUser } from './types';

/**
 * LIVE FETCH (optional mode — requires a logged-in Instagram `sessionid` cookie).
 *
 * IMPORTANT / REALITY CHECK:
 * - Instagram has NO public API that returns a personal account's follower
 *   list for just a username. Anyone can see *why*: without an authenticated
 *   session, follower lists are behind login + anti-bot checks.
 * - This client therefore sends the user's own session cookie to the same
 *   web endpoints Instagram.com itself uses. It works, but:
 *     1. It is against Instagram's Terms of Service.
 *     2. Repeated/background polling can trigger checkpoints or a ban.
 *     3. iOS does not allow true continuous background polling anyway
 *        (see notifications.ts / background.ts).
 *   Use at your own risk, space requests out, and prefer the safe
 *   "Import official export" mode for anything you ship to a store.
 */

const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function headers(sessionId: string, dsUserId?: string | null) {
  const cookie = dsUserId ? `sessionid=${sessionId}; ds_user_id=${dsUserId}` : `sessionid=${sessionId}`;
  return {
    Cookie: cookie,
    'User-Agent': UA,
    'X-IG-App-ID': '936619743392459',
    Accept: 'application/json',
  };
}

async function fetchJson(url: string, sessionId: string, dsUserId?: string | null) {
  const res = await fetch(url, { headers: headers(sessionId, dsUserId) });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      'Instagram rejected the session (401/403). It has expired or Instagram blocked the request. Log in again on instagram.com, copy a fresh sessionid, and try again. Do not retry repeatedly.',
    );
  }
  if (res.status === 429) {
    throw new Error('Instagram rate-limited this account (429). Wait at least a few hours before checking again.');
  }
  if (!res.ok) throw new Error(`Instagram request failed (${res.status}).`);
  return res.json();
}

export async function resolveUserId(
  username: string,
  sessionId: string,
  dsUserId?: string | null,
): Promise<string> {
  const clean = username.trim().replace(/^@/, '');
  const data = await fetchJson(
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(clean)}`,
    sessionId,
    dsUserId,
  );
  const id = data?.data?.user?.id;
  if (!id) throw new Error('Could not find that username. Check spelling and that the account is public or you follow it.');
  return String(id);
}

type Page = { users?: any[]; next_max_id?: string | null };

async function fetchAllPages(
  kind: 'followers' | 'following',
  userId: string,
  sessionId: string,
  dsUserId: string | null | undefined,
  onProgress?: (count: number) => void,
): Promise<IGUser[]> {
  const out: IGUser[] = [];
  let maxId: string | null = null;
  let guard = 0;
  do {
    const url =
      `https://www.instagram.com/api/v1/friendships/${userId}/${kind}/` +
      `?count=100` +
      (maxId ? `&max_id=${encodeURIComponent(maxId)}` : '');
    const page: Page = await fetchJson(url, sessionId, dsUserId);
    for (const u of page.users ?? []) {
      out.push({
        id: String(u.pk ?? u.id ?? u.username),
        username: String(u.username ?? ''),
        fullName: String(u.full_name ?? ''),
        profilePicUrl: u.profile_pic_url as string | undefined,
        isPrivate: u.is_private as boolean | undefined,
        isVerified: u.is_verified as boolean | undefined,
      });
    }
    onProgress?.(out.length);
    maxId = page.next_max_id ?? null;
    guard += 1;
    if (guard > 200) break; // hard safety cap: 200 pages * 100 = 20k users per list
  } while (maxId);
  return out.filter((u) => u.username);
}

export async function fetchFollowersAndFollowing(
  username: string,
  sessionId: string,
  dsUserId?: string | null,
  onProgress?: (msg: string, count: number) => void,
): Promise<{ followers: IGUser[]; following: IGUser[] }> {
  const userId = await resolveUserId(username, sessionId, dsUserId);
  const followers = await fetchAllPages('followers', userId, sessionId, dsUserId, (n) =>
    onProgress?.('Fetching followers…', n),
  );
  const following = await fetchAllPages('following', userId, sessionId, dsUserId, (n) =>
    onProgress?.('Fetching following…', n),
  );
  return { followers, following };
}

/** Parse "sessionid=...; ds_user_id=..." style cookie string, or a bare sessionid. */
export function parseSessionInput(input: string): { sessionId: string; dsUserId: string | null } {
  const text = input.trim();
  const sid = text.match(/sessionid=([^;\s]+)/)?.[1] ?? (text.includes(';') ? null : text || null);
  const ds = text.match(/ds_user_id=([^;\s]+)/)?.[1] ?? null;
  if (!sid) throw new Error('No sessionid found. Paste just the sessionid value, or the full cookie string.');
  return { sessionId: sid, dsUserId: ds };
}
