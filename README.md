# Who Unfollowed Me — Instagram follower tracker (React Native / Expo)

Cross-platform (Android + iOS) app that:
1. Saves a snapshot of your followers/following.
2. On the next check, compares snapshots and finds **who unfollowed you**, new followers, and who is not following you back.
3. Sends a **local notification** ("@x unfollowed you") when a periodic background check finds new unfollowers.

## ⚠️ The one thing you must know first

**Typing any username alone cannot fetch its followers.** Instagram has no public API for that.
Follower lists are only visible to a logged-in session. Every public "unfollow tracker" app
therefore uses one of these two methods, and this app supports both:

| Mode | How | Risk |
|---|---|---|
| **A. Session (live)** | User logs in on instagram.com, copies their own `sessionid` cookie into the app. App calls the same endpoints instagram.com uses. | Against Instagram ToS. Repeated polling can trigger checkpoints/bans. Use sparingly. |
| **B. Official export import (safe)** | Instagram Settings → Accounts Centre → Download your information → Followers and following (JSON) → import `followers_1.json` / `following.json`. Repeat days later to compare. | None. This is Instagram's own data export. Recommended. |

Also: **true continuous/real-time fetching is impossible on phones.** iOS and Android only allow
periodic background work (OS-scheduled, a few times a day). The app registers an hourly
`expo-background-task` task; the OS decides the real timing. For guaranteed real-time alerts you
would need a 24/7 server polling with stored sessions (backend product + ban risk) — out of scope
for a phone-only app.

## Run it (dev)

```bash
npm install
npx expo start
# scan the QR with Expo Go (Android) — for notifications/background fetch use a dev build:
npx expo run:android
npx expo run:ios   # macOS + Xcode required
```

> Notifications and background fetch do **not** fully work in Expo Go on newer SDKs — use a development build (`npx expo run:android` / `ios`, or an EAS dev build).

## Build for store (Android APK/AAB + iOS)

```bash
npm install -g eas-cli
eas login
eas build:configure
eas build --platform android --profile preview   # APK to test
eas build --platform android --profile production # AAB for Play Store
eas build --platform ios --profile production     # requires Apple Developer account ($99/yr)
eas submit --platform android
eas submit --platform ios
```

## How to use

1. **Setup tab** → Option A: enter username + paste `sessionid` from instagram.com cookies
   (DevTools → Application → Cookies), tap *Connect & fetch now*. Or Option B: import your
   official export files.
2. First fetch = baseline snapshot.
3. **Home → Check now** (or pull-to-refresh, or near-hourly background check): fetches again,
   diffs against the previous snapshot, lists unfollowers/new followers/not-following-back,
   and notifies you locally about new unfollowers.
4. Tap any user → opens their Instagram profile.

## Project layout

```
App.tsx                     UI (Home / Unfollowers / Not following back / Setup)
src/lib/types.ts            IGUser, Snapshot, AppSettings, DiffResult
src/lib/diff.ts             snapshot → unfollowers / new / not-following-back logic
src/lib/instagram.ts        session-based fetch (resolveUserId, paginated followers/following)
src/lib/parseImport.ts      parsers for Instagram's official JSON/HTML export + pasted lists
src/lib/storage.ts          AsyncStorage persistence (snapshots, settings)
src/lib/notifications.ts    permission + unfollower alert notification
src/lib/background.ts       expo-background-task periodic check + notify on new unfollowers
```

## Store-review reality check

- Ship **Option B framing** publicly, or expect Play/App Store review trouble: submitting a
  `sessionid`, mimicking Instagram endpoints, and using the Instagram trademark ("Insta…") in
  the app name/icon can get rejected. Keep the name generic ("Who Unfollowed Me"), don't use
  Instagram's logo, and have a privacy policy (data stays on-device in this app).
- A private/personal build for yourself and friends has no review gate — build a preview APK
  with EAS and install it directly.

## Privacy

All snapshots and the optional session are stored only on the device (AsyncStorage). Nothing is
sent to any server owned by this app.
