import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

// Shape follows Expo SDK 58 docs (shouldShowBanner/shouldShowList; shouldShowAlert is deprecated).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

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
      // eslint-disable-next-line import/namespace -- SDK 58 documents Notifications.AndroidImportance; the resolver plugin cannot see through expo-notifications' re-exports.
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#E1306C',
    });
  }
  return true;
}

/** Local test notification (server-sent unfollow pushes arrive via Expo Push Service). */
export async function notifyTest(): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Test notification',
      body: 'Notifications work on this device. Real unfollow alerts come from the server.',
    },
    trigger:
      Platform.OS === 'android'
        ? { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, channelId: 'unfollowers', seconds: 1 }
        : { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1 },
  });
}
