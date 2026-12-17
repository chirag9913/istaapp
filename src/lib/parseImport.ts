import type { IGUser } from './types';

/**
 * Parses the files Instagram gives you in
 * Settings > Accounts Centre > Your information and permissions
 * > Download your information > Followers and following (JSON).
 *
 * followers_1.json shape: [{ string_list_data: [{ value: "username",
 *   href: "https://www.instagram.com/username", timestamp: ... }] }, ...]
 * following.json shape:  { relationships_following: [ same entries ] }
 */
export function parseFollowersJson(text: string): IGUser[] {
  const data = JSON.parse(text);
  const entries: any[] = Array.isArray(data) ? data : data?.relationships_followers ?? [];
  return toUsers(entries);
}

export function parseFollowingJson(text: string): IGUser[] {
  const data = JSON.parse(text);
  const entries: any[] = Array.isArray(data)
    ? data
    : data?.relationships_following ?? data?.relationships_followers ?? [];
  return toUsers(entries);
}

function toUsers(entries: any[]): IGUser[] {
  const seen = new Map<string, IGUser>();
  for (const e of entries) {
    const item = e?.string_list_data?.[0];
    const username: string | undefined = item?.value;
    if (!username) continue;
    seen.set(username.toLowerCase(), {
      id: username.toLowerCase(),
      username,
      fullName: '',
    });
  }
  return [...seen.values()];
}

/** Very small HTML fallback: instagram.com/<username> links in exported HTML. */
export function parseFollowersHtml(html: string): IGUser[] {
  const seen = new Map<string, IGUser>();
  const re = /instagram\.com\/([A-Za-z0-9._]+)\/?["'\s<]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const username = m[1];
    if (['explore', 'reel', 'p', 'accounts'].includes(username)) continue;
    seen.set(username.toLowerCase(), {
      id: username.toLowerCase(),
      username,
      fullName: '',
    });
  }
  return [...seen.values()];
}

/** Paste-a-list: one username per line, or comma separated. */
export function parsePastedUsernames(text: string): IGUser[] {
  const names = text
    .split(/[\s,]+/)
    .map((s) => s.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/$/, ''))
    .filter((s) => /^[A-Za-z0-9._]{1,30}$/.test(s));
  const seen = new Map<string, IGUser>();
  for (const username of names) {
    seen.set(username.toLowerCase(), { id: username.toLowerCase(), username, fullName: '' });
  }
  return [...seen.values()];
}

export function dedupe(users: IGUser[]): IGUser[] {
  const m = new Map<string, IGUser>();
  for (const u of users) if (u.username) m.set(u.username.toLowerCase(), u);
  return [...m.values()];
}
