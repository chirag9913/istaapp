import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { IGUser } from './types';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
} as any);

// Fire "now" (1s interval trigger is the typed public API for immediate delivery).
function immediateTrigger() {
  return Platform.OS === 'android'
    ? {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        channelId: 'unfollowers',
        seconds: 1,
      }
    : {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 1,
      };
}

export async function ensureNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const req = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  });
  if (!req.granted) return false;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('unfollowers', {
      name: 'Unfollow alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#E1306C',
    });
  }
  return true;
}

export async function notifyUnfollowers(unfollowers: IGUser[]): Promise<void> {
  if (unfollowers.length === 0) return;
  const names = unfollowers.slice(0, 3).map((u) => `@${u.username}`).join(', ');
  const extra = unfollowers.length > 3 ? ` and ${unfollowers.length - 3} more` : '';
  await Notifications.scheduleNotificationAsync({
    content: {
      title: unfollowers.length === 1 ? '1 person unfollowed you' : `${unfollowers.length} people unfollowed you`,
      body: `${names}${extra} unfollowed you. Tap to open the app.`,
      data: { type: 'unfollowers', usernames: unfollowers.map((u) => u.username) },
      sound: 'default',
    },
    trigger: immediateTrigger() as any,
  });
}

export async function notifyTest(): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Test notification',
      body: 'Unfollow alerts are working on this device.',
      data: { type: 'test' },
    },
    trigger: immediateTrigger() as any,
  });
}
