import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { fetchFollowersAndFollowing } from './instagram';
import { diffSnapshots } from './diff';
import {
  loadSeenUnfollowers,
  loadSettings,
  loadSnapshots,
  saveSeenUnfollowers,
  saveSettings,
  saveSnapshot,
} from './storage';
import { notifyUnfollowers } from './notifications';
import type { Snapshot } from './types';

export const BACKGROUND_TASK = 'ig-unfollower-check';

/**
 * REALITY CHECK — "fetch continuously" is not possible on iOS/Android:
 * - iOS gives background tasks a small time budget, a few times per day,
 *   scheduled by the OS (BGTaskScheduler). No exact-interval guarantee,
 *   and the app may be killed.
 * - Android (WorkManager via Expo) is similar: periodic work is delayed
 *   under battery optimisation.
 * So: this runs *periodically*, checks for new unfollowers, and sends a
 * local notification if any are found. Opening the app also runs an
 * immediate foreground check (see App.tsx).
 * Guaranteed real-time alerts would need a server polling Instagram
 * 24/7 with stored sessions — a backend product carrying ban/ToS risk
 * for every stored account. Not a phone-only feature.
 */
TaskManager.defineTask(BACKGROUND_TASK, async () => {
  try {
    const settings = await loadSettings();
    if (!settings.trackedUsername || !settings.sessionId || !settings.notificationsEnabled) {
      return BackgroundTask.BackgroundTaskResult.NoData;
    }
    const snapshots = await loadSnapshots();
    const prev = snapshots.length ? snapshots[snapshots.length - 1] : null;

    const { followers, following } = await fetchFollowersAndFollowing(
      settings.trackedUsername,
      settings.sessionId,
      settings.dsUserId,
    );
    const snap: Snapshot = {
      id: `${Date.now()}`,
      username: settings.trackedUsername,
      takenAt: Date.now(),
      source: 'session',
      followers,
      following,
    };
    await saveSnapshot(snap);
    await saveSettings({ ...settings, lastCheckAt: Date.now() });

    const diff = diffSnapshots(prev, snap);
    const seen = new Set(await loadSeenUnfollowers());
    const fresh = diff.unfollowers.filter((u) => !seen.has(u.username.toLowerCase()));
    if (fresh.length > 0) {
      await notifyUnfollowers(fresh);
      await saveSeenUnfollowers([...seen, ...fresh.map((u) => u.username.toLowerCase())]);
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    return BackgroundTask.BackgroundTaskResult.NoData;
  } catch {
    // Background failures stay silent (e.g. expired session) — the user
    // gets a clear error on the next foreground check.
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundCheck(): Promise<boolean> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) return false;
    const already = await TaskManager.isTaskRegisteredAsync(BACKGROUND_TASK);
    if (!already) {
      await BackgroundTask.registerTaskAsync(BACKGROUND_TASK, {
        minimumInterval: 60 * 60, // seconds — the OS decides the real schedule
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function unregisterBackgroundCheck(): Promise<void> {
  try { await BackgroundTask.unregisterTaskAsync(BACKGROUND_TASK); } catch {}
}
