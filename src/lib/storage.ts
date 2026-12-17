import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppSettings, Snapshot } from './types';

const SNAPSHOTS_KEY = 'ig-tracker:snapshots:v1';
const SETTINGS_KEY = 'ig-tracker:settings:v1';
const SEEN_UNFOLLOWERS_KEY = 'ig-tracker:seen-unfollowers:v1';

export const defaultSettings: AppSettings = {
  trackedUsername: null,
  sessionId: null,
  dsUserId: null,
  notificationsEnabled: true,
  lastCheckAt: null,
  intervalHours: 6,
};

export async function loadSnapshots(): Promise<Snapshot[]> {
  const raw = await AsyncStorage.getItem(SNAPSHOTS_KEY);
  if (!raw) return [];
  try { return JSON.parse(raw) as Snapshot[]; } catch { return []; }
}

export async function saveSnapshot(s: Snapshot): Promise<Snapshot[]> {
  const all = await loadSnapshots();
  const next = [...all, s].sort((a, b) => a.takenAt - b.takenAt);
  // Keep last 30 snapshots so storage stays bounded.
  const trimmed = next.slice(-30);
  await AsyncStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export async function loadSettings(): Promise<AppSettings> {
  const raw = await AsyncStorage.getItem(SETTINGS_KEY);
  if (!raw) return defaultSettings;
  try { return { ...defaultSettings, ...(JSON.parse(raw) as Partial<AppSettings>) }; }
  catch { return defaultSettings; }
}

export async function saveSettings(s: AppSettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export async function loadSeenUnfollowers(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(SEEN_UNFOLLOWERS_KEY);
  try { return raw ? (JSON.parse(raw) as string[]) : []; } catch { return []; }
}

export async function saveSeenUnfollowers(list: string[]): Promise<void> {
  await AsyncStorage.setItem(SEEN_UNFOLLOWERS_KEY, JSON.stringify(list));
}

export async function clearAll(): Promise<void> {
  await AsyncStorage.multiRemove([SNAPSHOTS_KEY, SETTINGS_KEY, SEEN_UNFOLLOWERS_KEY]);
}
