# Guard phone app (Android and iPhone)

Fauzan, 28 Nov 2026: "We build. Publish can wait." This replaces the earlier hand-over to Fitri (`docs/archive/FITRI_PHONE_APP_HANDOVER.md`, 5 Nov 2026); since 23 Nov the team builds every change directly.

**Status: source only.** Nothing is compiled, signed, installed on a real phone, published or switched on. The app is useless until a server has `GUARD_PHONE=on` (see `docs/GUARD_PHONE.md`).

## What it is

The guard screen that already exists in the PWA (`#guard-phone`: enrol, face plus PIN, duty screen, SOS) wrapped as a real app with [Capacitor](https://capacitorjs.com) 8, in `apps/guard-app`. The app opens straight on the guard screen; there is no office sign-in in it.

What the app adds over the browser:

| | Browser (PWA) | App |
| --- | --- | --- |
| Heartbeat and on-duty location | Only while the screen is open | Also with the screen locked, during duty only: a location watcher, started when a heartbeat says the shift has begun and stopped when it has ended or the guard signs out (`@capacitor-community/background-geolocation`). Android shows a "Prima: on duty" notification while it runs (a foreground service); iPhone uses background location |
| Enrolment | Open the office link on the phone | Paste the office link into the enrol screen (the link cannot open the app by itself) |
| Phone backup | n/a | Android backup is off, so the device secret is not copied to a backup |

The server rules do not change: a location is kept only on duty, at most once a minute, and only with the person's signed consent when that gate is on (rule `OPS-GUARD-PHONE`). Each watcher fix sends the heartbeat only when one is due (`beatDue` in `apps/web/src/native-guard.ts`); a fix up to 2 minutes old is reused instead of asking the GPS again.

## Files

| Part | File |
| --- | --- |
| App helpers (native check, watcher, heartbeat timing, pasted link) | `apps/web/src/native-guard.ts`, test `apps/web/test/native-guard.cjs` |
| Guard screen changes | `apps/web/src/views/GuardPhone.tsx` (paste link, locked-screen heartbeat, settings button), `apps/web/src/App.tsx` (guard screen only in the app) |
| App project | `apps/guard-app` (`capacitor.config.ts`, `android/`, `ios/`). Not a workspace of the root package, so CI and the web build do not install the phone tools |
| Android test build | `.github/workflows/guard-app-android.yml` (run by hand, asks for the API address, gives a test APK to download) |

Permissions asked: camera (face photo), location while in use and always (iPhone asks for "always" for the locked screen), foreground service for location and notifications (Android).

## How to build

**Android test app (no store):** in GitHub, Actions, "Guard app (Android test build)", Run workflow, type the API address. Download `prima-guard-debug-apk` and install it on a test phone (allow installing from this source). This container cannot build it because the Android tools download is blocked here.

**On a Mac (when GitHub Actions does not run):** install Node 22, then for Android, Android Studio (it brings the Android tools and Java), and for iPhone, Xcode from the App Store. From the repository root:

1. `npm ci`, then `npm run build -w @prima/core`, then `VITE_API_URL=<staging-api-url> npm run build -w @prima/web`.
2. `cd apps/guard-app && npm ci && node copy-web.cjs` (copies the web build into `www/` with `guard.html` as the start page, so the app loads only the guard screens: 1.3 MB instead of the office app's 3.0 MB, 13 Dec 2026).
3. Android: `npx cap sync android && npx cap open android`, then in Android Studio Build > Build APK(s). The file is in `android/app/build/outputs/apk/debug/`. Or plug in a phone with USB debugging on and press Run.
4. iPhone: `npx cap sync ios && npx cap open ios`, choose your Apple ID under Signing & Capabilities, plug in the iPhone and press Run.

**iPhone:** needs a Mac with Xcode. From `apps/guard-app`: `npm ci`, then from the repository root build the web with `VITE_API_URL=<staging-api-url>`, then `npm run ios:open` and run it on a phone from Xcode with a free Apple ID (7-day test install) or a paid developer account.

## Before it can be used

1. The server: guard phones switched on (`docs/GUARD_PHONE.md` switch-on steps), and the app origins added to `WEB_ORIGIN`: `https://localhost` (Android) and `capacitor://localhost` (iPhone).
   On staging, one command does the secret, the switch and the app origins: `az login`, then `infra/guard-phone-staging-on.sh` (shows the plan) and `infra/guard-phone-staging-on.sh --apply`. It stops if the staging image does not have the guard phone code yet. While the trial is on, `infra/check-staging.sh` (and so the staging deploy) accepts the website followed by only these two app origins, with a reminder; any other extra origin still fails.
   To end the trial: `infra/guard-phone-staging-on.sh --off` (shows the plan), then `--off --apply`. It removes `GUARD_PHONE` and `GUARD_PHONE_SECRET`, takes only the app origins out of `WEB_ORIGIN` (the website and anything else stay), removes the container secret and waits until the API reports guard phones off; the Key Vault secret is kept for a later trial. Switching off by setting `GUARD_PHONE=off` alone leaves the app origins behind, and the staging check fails until `--off --apply` is run. Both directions are tested offline in `scripts/guard-phone-staging.test.mjs`. Guards must also be let past the IT pilot gate (`PILOT-IT`) and have a sign-in user (`guard-logins.ts`).
2. Pilot test on real phones, one Android and one iPhone, before any guard pilot (Fauzan, 28 Nov 2026). Pass only when every line holds:
   - Enrol, face and PIN sign-in, and SOS work.
   - **Location keeps sending with the screen locked during duty.** Sign in, lock the phone, keep it in a pocket for a full shift. On CMS, Guard phones, the guard stays Live and the last heartbeat is never older than the offline limit. Repeat with the phone left still on a desk for 30 minutes.
   - **Location stops when duty ends.** After the shift end, the "Prima: on duty" notification goes away (Android), the location arrow goes away (iPhone), and CMS shows the guard off duty with no location. Signing out also stops it at once.
   - The phone is not reading location before the shift starts (no notification, no location arrow).
   - Battery use over the shift is acceptable. Some Android makers stop background apps; guards may need to set Prima to "not optimised" for battery.
   - The guard opens the app at the start of the shift: the locked-screen watcher starts on the first heartbeat that says the shift has begun, which needs the app open (or the screen on) at that moment.
3. To publish later (not now): confirm the app id `com.primaplatinumtech.guard` and the name "Prima Guard", make the app icons, a Google Play account (USD 25 once) and an Apple Developer account (USD 99 a year), a signing key kept in Key Vault, and store privacy answers that match the PDPA consent.

## Privacy for the stores (13 Dec 2026)

Whole-system review action 4 (Fauzan, 13 Dec 2026: "Yes, start all four"). Publishing stays private: Apple Custom App
through Apple Business Manager and a Managed Google Play private app, never a public listing for now.

- **iPhone privacy manifest:** `apps/guard-app/ios/App/App/PrivacyInfo.xcprivacy`, in the app target's resources. It
  declares the three kinds of data the app collects: the face photo (Photos or Videos), precise location and the staff
  number (User ID). All are linked to the guard, used for app functionality only and never for tracking. It also lists
  UserDefaults (reason CA92.1). The App Store "App Privacy" answers must say the same.
- **Google Play forms** (in the Play Console, not files): Data safety lists photos, precise location and user IDs,
  collected, not shared, encrypted in transit, needed for the app to work. The foreground service declaration names
  location ("send the duty heartbeat and location to CMS while the guard is on duty") with a short video of a shift
  start and end.
- **Face notice on the phone:** before the first face photo, the guard sees "Before your face photo": what it is for
  (only to check it is them signing in for duty), who sees it (company HR checks it once, not shared outside the
  company), how long it is kept (as in the privacy notice signed with the PDPA officer) and that SOS works without it.
  The guard presses "I agree, take my face photo" or "Not now". The legal consent stays the paper one
  (`packages/core/src/paper-consent.ts`); this screen only tells the guard before the camera opens.

## Open

- The device secret stays in the app's own storage (the WebView's local storage, private to the app, backup off), not in the Android Keystore or iPhone Keychain. Moving it there is a later step.
- No QR scan for enrolment yet; the guard pastes the link.
- iPhone background location depends on the guard choosing "Always". If they choose "While using", the heartbeat stops when the screen locks, as in the browser.
- Patrol checkpoints stay NFC taps on the site device; the phone's location is not patrol proof.
