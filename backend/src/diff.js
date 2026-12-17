/**
 * Identity matching: prefer Instagram's stable numeric user id (pk) when
 * available, because usernames can change — a rename must not look like an
 * unfollow + a new follower. Imported users have id === username, so those
 * fall back to username matching. A user matches if ANY key matches.
 */
const nameKey = (u) => `name:${String(u.username ?? '').toLowerCase()}`;
const stableIdKey = (u) => {
  const id = String(u.id ?? '');
  return id && id !== String(u.username ?? '').toLowerCase() ? `id:${id}` : null;
};
const keysOf = (u) => [stableIdKey(u), nameKey(u)].filter(Boolean);
const keySet = (list) => new Set((list ?? []).flatMap(keysOf));

const subtract = (a, b) => {
  const bKeys = keySet(b);
  return (a ?? []).filter((u) => u.username && !keysOf(u).some((k) => bKeys.has(k)));
};

export function diffSnapshots(prevFollowers, prevFollowing, currFollowers, currFollowing) {
  const followers = currFollowers ?? [];
  const following = currFollowing ?? [];
  const notFollowingBack = subtract(following, followers);
  const followerKeys = keySet(followers);
  const mutuals = following.filter((u) => keysOf(u).some((k) => followerKeys.has(k)));

  if (!prevFollowers) {
    return { unfollowers: [], newFollowers: [], renamedFollowers: [], notFollowingBack, whoIUnfollowed: [], mutuals };
  }

  // Same stable pk, different username = follower changed their name.
  const prevById = new Map();
  for (const u of prevFollowers) {
    const k = stableIdKey(u);
    if (k) prevById.set(k, u);
  }
  const renamedFollowers = [];
  for (const u of followers) {
    const k = stableIdKey(u);
    const prev = k ? prevById.get(k) : null;
    if (prev && String(prev.username ?? '').toLowerCase() !== String(u.username ?? '').toLowerCase()) {
      renamedFollowers.push({
        id: String(u.id),
        oldUsername: prev.username,
        newUsername: u.username,
        fullName: u.fullName ?? '',
      });
    }
  }

  return {
    unfollowers: subtract(prevFollowers, followers),
    newFollowers: subtract(followers, prevFollowers),
    renamedFollowers,
    notFollowingBack,
    whoIUnfollowed: subtract(prevFollowing ?? [], following),
    mutuals,
  };
}
