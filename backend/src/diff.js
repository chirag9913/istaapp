const key = (u) => String(u.username ?? '').toLowerCase();
const subtract = (a, b) => {
  const bSet = new Set((b ?? []).map(key));
  return (a ?? []).filter((u) => u.username && !bSet.has(key(u)));
};

export function diffSnapshots(prevFollowers, prevFollowing, currFollowers, currFollowing) {
  const followers = currFollowers ?? [];
  const following = currFollowing ?? [];
  const notFollowingBack = subtract(following, followers);
  const followerSet = new Set(followers.map(key));
  const mutuals = following.filter((u) => followerSet.has(key(u)));

  if (!prevFollowers) {
    return { unfollowers: [], newFollowers: [], notFollowingBack, whoIUnfollowed: [], mutuals };
  }
  return {
    unfollowers: subtract(prevFollowers, followers),
    newFollowers: subtract(followers, prevFollowers),
    notFollowingBack,
    whoIUnfollowed: subtract(prevFollowing ?? [], following),
    mutuals,
  };
}
