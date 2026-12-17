import type { DiffResult, IGUser, Snapshot } from './types';

const byUsername = (u: IGUser) => u.username.toLowerCase();
const toMap = (list: IGUser[]) => new Map(list.map((u) => [byUsername(u), u]));
const subtract = (a: IGUser[], b: IGUser[]) => {
  const bSet = new Set(b.map(byUsername));
  return a.filter((u) => !bSet.has(byUsername(u)));
};

export function diffSnapshots(prev: Snapshot | null, curr: Snapshot): DiffResult {
  const notFollowingBack = subtract(curr.following, curr.followers);
  const mutuals = curr.following.filter((u) => {
    const f = new Set(curr.followers.map(byUsername));
    return f.has(byUsername(u));
  });

  if (!prev) {
    return {
      unfollowers: [],
      newFollowers: [],
      notFollowingBack,
      whoIUnfollowed: [],
      mutuals,
    };
  }

  return {
    unfollowers: subtract(prev.followers, curr.followers),
    newFollowers: subtract(curr.followers, prev.followers),
    notFollowingBack,
    whoIUnfollowed: subtract(prev.following, curr.following),
    mutuals,
  };
}
