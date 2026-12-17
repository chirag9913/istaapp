export type IGUser = {
  id: string;
  username: string;
  fullName: string;
  profilePicUrl?: string;
  isPrivate?: boolean;
  isVerified?: boolean;
};

export type Snapshot = {
  id: string;
  username: string; // owner username being tracked
  takenAt: number; // epoch ms
  source: 'session' | 'import' | 'paste';
  followers: IGUser[];
  following: IGUser[];
};

export type AppSettings = {
  trackedUsername: string | null;
  sessionId: string | null;
  dsUserId: string | null;
  notificationsEnabled: boolean;
  lastCheckAt: number | null;
  intervalHours: number;
};

export type DiffResult = {
  unfollowers: IGUser[]; // were followers, now not
  newFollowers: IGUser[];
  notFollowingBack: IGUser[]; // I follow, they don't follow me (current snapshot)
  whoIUnfollowed: IGUser[];
  mutuals: IGUser[];
};
