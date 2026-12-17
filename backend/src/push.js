import { Expo } from 'expo-server-sdk';

const expo = new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN || undefined });

/** Sends an Expo push ("@x unfollowed you") to one device token. No-op without a valid token. */
export async function sendUnfollowPush(pushToken, unfollowers) {
  if (!pushToken || !unfollowers?.length) return { sent: 0, reason: 'no-token-or-no-unfollowers' };
  if (!Expo.isExpoPushToken(pushToken)) return { sent: 0, reason: 'invalid-token' };

  const names = unfollowers.slice(0, 3).map((u) => `@${u.username}`).join(', ');
  const extra = unfollowers.length > 3 ? ` and ${unfollowers.length - 3} more` : '';
  const messages = [
    {
      to: pushToken,
      sound: 'default',
      title: unfollowers.length === 1 ? '1 person unfollowed you' : `${unfollowers.length} people unfollowed you`,
      body: `${names}${extra} unfollowed you. Tap to open the app.`,
      data: { type: 'unfollowers', usernames: unfollowers.map((u) => u.username) },
    },
  ];

  let sent = 0;
  for (const chunk of expo.chunkPushNotifications(messages)) {
    const tickets = await expo.sendPushNotificationsAsync(chunk);
    for (const ticket of tickets) {
      if (ticket.status === 'ok') sent += 1;
      else console.warn('[push] ticket error:', ticket.message);
    }
  }
  return { sent };
}
