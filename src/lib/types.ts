export type IGUser = {
  id: string;
  username: string;
  fullName: string;
  profilePicUrl?: string | null;
  isPrivate?: boolean;
  isVerified?: boolean;
};

export type RenamedFollower = {
  id: string;
  oldUsername: string;
  newUsername: string;
  fullName: string;
};

export type TrackEvent = {
  type: 'unfollow';
  username: string;
  fullName: string;
  detectedAt: number;
};

/** Mirror of the backend GET /api/report/:deviceId payload. */
export type Report = {
  deviceId: string;
  username: string;
  status: 'ok' | 'session_expired' | 'error';
  lastError: string | null;
  lastCheckedAt: number | null;
  followersCount: number;
  followingCount: number;
  mutualsCount: number;
  unfollowers: IGUser[];
  newFollowers: IGUser[];
  renamedFollowers: RenamedFollower[];
  notFollowingBack: IGUser[];
  events: TrackEvent[];
  hasBaseline: boolean;
};
