# Who Unfollowed Me — Instagram unfollower tracker (server + mobile app)

Real architecture: **the cloud server does all the heavy, continuous work. The phone app is a thin client that shows results instantly.**

```
Phone app (Expo / React Native, Android + iOS)
   │  HTTPS        ▲  Expo Push ("@x unfollowed you")
   ▼               │
Backend server on Render  ── polls Instagram every ~30 min ──►  instagram.com
   │  fetch followers/following with the user's sessionid, diff vs last snapshot,
   │  store snapshots + unfollow events, send push when someone unfollows
```

- The phone **never** talks to Instagram and **never** asks for a password. There is no password field anywhere in this project.
- The user pastes a `sessionid` (copied from their own browser login on instagram.com) **once** in the app. It is sent over HTTPS to **their own** server, stored AES-256-GCM encrypted, and is not kept on the phone.

## ⚠️ Hard limits (no app can bypass these)

1. **Username alone cannot fetch followers.** Instagram only shows a follower list to a logged-in session. Anyone promising "just type any username" is faking/toying/scamming.
2. **A phone cannot poll continuously** — iOS/Android block that. That's exactly why polling lives on the server (this repo's design). The OS limits that apply to phones no longer apply, but the server still must poll politely (rate limits/checkpoints).
3. **Using a sessionid this way is against Instagram's ToS** and can trigger checkpoints/bans. Datacenter IPs (Render etc.) get challenged more often than a phone IP. Sessions expire (401/403) — then re-connect a fresh sessionid in the app. Use at your own risk.
4. **Never share your password or sessionid with anyone** (including in chat). Anyone holding a sessionid effectively holds a login key to the account.

## Deploy the backend on Render (free tier works)

Blueprint method:
1. Push this repo to GitHub.
2. Render dashboard → **New +** → **Blueprint** → select the repo → **Apply**. `render.yaml` creates the web service (root dir `backend`, build `npm install`, start `npm start`, health check `/health` — see `render.yaml:1`).
3. In the service **Environment** tab set:
   - `ENCRYPTION_KEY` — long random string (Blueprint can generate it). Generate manually: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   - `POLL_INTERVAL_MINUTES` — `30` (default; minimum 5)
   - `TRACKER_API_KEY` — optional shared secret; if set, the app must send it (Setup screen field)
   - `EXPO_ACCESS_TOKEN` — optional, from expo.dev → Settings → Access tokens (for reliable pushes)
4. Your server URL is like `https://ig-unfollower-tracker.onrender.com`. Put it in the app's **`.env`** as `EXPO_PUBLIC_API_URL` (copy `.env.example` → `.env`) **before building the app** — Expo bakes it in, so friends never type a server URL. The Setup screen then shows it locked ("set by developer"); the manual field only appears when no env URL is configured (dev fallback).

Render free-tier notes: the service sleeps after inactivity (first check after sleep takes ~30–60s to wake) and its disk is ephemeral — snapshots reset on redeploy/restart. For persistence attach a paid persistent disk, mount at `/var/data`, and set `DATA_FILE=/var/data/db.json` (see `backend/.env.example:1`).

Manual method (instead of Blueprint): New → Web Service → connect repo → Root Directory `backend`, Build `npm install`, Start `npm start`, Health Check `/health`, same env vars.

## Run the backend locally

```bash
cd backend
npm install
# PowerShell:  $env:ENCRYPTION_KEY="any-long-random-string"; $env:PORT="3000"; npm start
# bash:        ENCRYPTION_KEY=any-long-random-string npm start
npm test   # mock-Instagram end-to-end tests (no real account needed)
curl http://localhost:3000/health
```

## API

| Endpoint | What it does |
|---|---|
| `GET /health` | Liveness (Render health check) |
| `POST /api/track` | Register/update a device: `{deviceId, username, sessionId, pushToken}` → runs baseline check on the server, returns report |
| `GET /api/report/:deviceId` | Latest server report (instant — no Instagram call) |
| `POST /api/check/:deviceId` | Force a fresh Instagram check now, diff, push-notify if new unfollowers |
| `DELETE /api/track/:deviceId` | Stop tracking and delete the stored (encrypted) session |

Mutating endpoints require header `x-api-key` **only if** `TRACKER_API_KEY` is set on the server.

Server env vars: see `backend/.env.example:1`. Polling loop + session-expired handling: `backend/src/server.js:1`.

## Run / build the phone app

```bash
npm install
npx expo start        # dev server; scan QR with Expo Go for a quick UI look
```

Push notifications and full native behaviour need a **development build** (Expo Go is limited):

```bash
npx eas-cli@latest init                                  # once — sets the EAS projectId the push token needs
npx eas-cli@latest build --profile development --platform android   # or ios
npx eas-cli@latest build --profile preview --platform android       # installable APK to test
npx eas-cli@latest build --profile production --platform android    # AAB for Play Store
npx eas-cli@latest build --profile production --platform ios        # needs Apple Developer account ($99/yr)
```

`eas.json` is committed with `development` / `preview` / `production` profiles. **Before any EAS build, replace `REPLACE-WITH-YOUR-RENDER-URL.onrender.com` in `eas.json` with your real Render URL** (cloud builds don't reliably upload a gitignored local `.env`; profile `env` is what gets inlined into the app binary). For local dev (`npx expo start` / `run:android`), a root `.env` with `EXPO_PUBLIC_API_URL=...` (see `.env.example`) does the same job.

## How a user connects (30 seconds)

1. Deploy the backend (above), put its URL in the app `.env` (`EXPO_PUBLIC_API_URL`), and build the app (`eas build`) — friends never enter a server URL.
2. **Easy way (for non-technical friends, recommended):** open the app → **Setup → Login with Instagram**. The real instagram.com login page opens *inside the app*; they type their password **only on Instagram's page** (the app has no password field and never sees it), tap "I finished logging in", type their @username, tap **Start tracking on server**. The app captures the session cookie automatically and sends it once to your server.
3. **Manual fallback:** in a browser, log in at instagram.com → DevTools → Application → Cookies → instagram.com → copy `sessionid` → paste in Setup → **Connect & start server tracking**.
4. Server takes the baseline snapshot. From then on it re-checks every ~30 min in the cloud; new unfollowers appear instantly via pull-to-refresh and arrive as push notifications. **Home → Check now on server** forces an immediate check.
5. Session expired? The app shows a warning — repeat step 3 with a fresh sessionid. **Stop tracking & delete server data** removes the session from the server.

## Verified vs not verified

- ✅ Backend end-to-end tested against a mock Instagram API (`backend/test/server.test.js:1`): baseline → a follower removed → unfollower detected, new follower detected, push sent exactly once, no duplicates on re-check, validation/404s. Cookie header delivery verified.
- ✅ App typechecks (`npx tsc --noEmit`) and passes `npx expo-doctor` (20/20) on Expo SDK 58. APIs used were checked against the v58 docs (background-task is **not** used by the app anymore — the server polls; the app only needs notifications, AsyncStorage, fetch).
- ❌ Not tested against real Instagram — that requires your session on your deployed server, which I must never receive. Instagram may challenge/block datacenter requests or expire sessions at any time; the server surfaces those errors in the report (`status: session_expired`) instead of failing silently.

## Project layout

```
backend/                    Node/Express server (Render)
  src/server.js             API + polling sweep + push on new unfollowers
  src/instagram.js          session-based follower/following fetch (raw http, sends Cookie)
  src/diff.js               snapshot diff (unfollowers/new/not-following-back/mutuals)
  src/crypto.js             AES-256-GCM encrypt/decrypt of stored sessionids
  src/store.js              JSON file store (DATA_FILE; use a persistent disk on Render)
  src/push.js               Expo Push send
  test/server.test.js       mock-Instagram end-to-end tests
src/app/                    Expo Router screens (_layout.tsx, index.tsx = whole UI)
src/lib/backend.ts          thin API client + Expo push-token registration
src/lib/storage.ts          on-phone settings (server URL, deviceId — never the session)
src/lib/notifications.ts    local notification permission/test
render.yaml                 Render Blueprint for one-click backend deploy
```

## Store-review reality check

Session-based Instagram scraping violates Instagram's ToS and apps doing it publicly risk store rejection (and trademark issues with "Insta" branding/logo). For personal/small use, an EAS preview APK sideloaded on your own phone + your own Render backend is the pragmatic path. Keep the app name generic ("Who Unfollowed Me") and have a privacy policy before submitting anywhere.
