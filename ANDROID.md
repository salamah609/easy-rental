# Easy Rental for Android

The Android app is the Easy Rental web app packaged with [Capacitor](https://capacitorjs.com) 8. It uses the same
Supabase backend, accounts, permissions and data as the website; every feature of the web app is available, with
native Android features on top.

| | |
|---|---|
| App ID | `com.salamah.easyrental` (cannot be changed after a Google Play release) |
| Name | Easy Rental / إيزي رنتال (follows the phone's language) |
| Android | 7.0 or newer (minSdk 24); built for Android 16 (target/compile SDK 36), e.g. Galaxy S26 Ultra |
| Version | `1.0.<build number>`; each test build installs over the previous one |

## Install the test APK on your Samsung phone
1. On GitHub open **Actions → android**, open the latest run with a green tick, scroll to **Artifacts** and download
   **EasyRental-android-1.0.N** (you must be signed in to GitHub; on the phone use Chrome).
2. The download is a zip: open it in **My Files** and tap `EasyRental-1.0.N-test.apk`.
3. Android asks to allow installs from this source (Chrome or My Files): allow it once, go back, tap **Install**.
4. If Play Protect shows "App not scanned" / "Unsafe app blocked", tap **More details → Install anyway**
   (test builds are signed with a test key, not a Play Store key).
5. Open **Easy Rental**, sign in with your usual account, and allow notifications when asked.

New test builds install over the previous one and keep you signed in.

## Check on your phone (about 10 minutes)
These are the parts automated tests cannot reach (real sensor, camera, notification tray). Please try each once:
1. Sign in, then **close and reopen** the app: you are still signed in.
2. My account → This phone → **Unlock with fingerprint** on; press Home, wait over a minute, reopen: the lock screen appears and your fingerprint opens it.
3. Customers → Add customer → document field → **Take a photo**: the camera opens, the photo is attached; try **Choose from gallery** too.
4. A booking → Payments → receipt → **PDF**: the share sheet opens; send it to yourself on **WhatsApp**. Then **Print** → Save as PDF.
5. Allow notifications; create a booking that starts in about 1 h 10 min: a reminder arrives about 10 minutes later.
6. Turn on Airplane mode: the offline banner appears; turn it off: it disappears and the data refreshes.
7. Switch Android to dark mode, and the app language to English and back to Arabic: layout, status bar and text follow.
8. Back gesture: closes an open dialog first, then goes to the previous page.
9. **Instant sync**: open the website on your computer and the app on the phone, both on Bookings; add or change a booking on the computer: the phone updates within a few seconds (and the other way round).

## What the app adds on the phone
| Feature | How it works |
|---|---|
| Fingerprint unlock | Settings → My account → **This phone → Unlock with fingerprint**. The app then asks for the fingerprint (or the phone's screen lock) on start and after a minute in the background. |
| Secure sign-in | The sign-in session is stored encrypted with the Android Keystore (not in plain web storage) and is excluded from backups. |
| Camera and gallery | Every photo/document field (customer ID, driving licence, vehicle photos, inspections, damage, invoices) offers **Take a photo**, **Choose from gallery** or **Choose a file**. Photos are resized to 1600 px before upload (fast on mobile data). |
| PDFs and exports | Contracts, receipts, invoices, inspection reports, CSV exports and QR codes open the **Android share sheet**: save to Files/Drive, or send by **WhatsApp**, e-mail… |
| Printing | Android print dialog (any printer, or Save as PDF). |
| Notifications | New alerts (overdue rentals and payments, unpaid balances, insurance and licence expiry, oil change and maintenance due, new online bookings…) and a reminder one hour before each pick-up and return. Settings → My account → This phone → **Notifications on this phone**; types muted under Notifications are not sent. |
| Sync with the desktop | **Instant**: a change made on the desktop (or another phone) appears within about 2 seconds, through Supabase Realtime; each user only receives changes they are allowed to see (row-level security). Also refreshes after every save, when the app returns to the foreground, when the connection comes back, and with **pull down to refresh**. A refresh never wipes a form you are typing in. |
| Offline | A banner shows when there is no connection; nothing is lost while typing, and data refreshes when it comes back. |
| Android integration | Back button/gesture (closes dialogs first), edge-to-edge display, keyboard keeps the field visible, status bar follows light/dark mode, Arabic RTL / English LTR. |
| Double taps | A button that is still working ignores further taps (no duplicate payments or bookings). |

### Permissions the app asks for
* **Camera**: only when you take a photo. Gallery photos use Android's photo picker (no storage permission).
* **Notifications** (Android 13+): once, after the first sign-in.
* **Fingerprint**: only if you turn on the app lock.
* Internet. No location, contacts, microphone or storage permissions; exact alarms are not used.

## Not yet available (needs your action)
* **Push notifications while the app is closed** (alerts created on the server, e.g. a booking made on the desktop at night)
  need Firebase Cloud Messaging: a Firebase project (`google-services.json`) and a server key for sending, plus a small
  database table for device tokens. Until then, alerts appear when the app is opened or running, and pick-up/return
  reminders fire on time even when it is closed.

## Build it yourself
```bash
npm ci
npm run build:android          # web files -> www/, then copied into android/
cd android && ./gradlew assembleDebug   # needs JDK 21 and the Android SDK (or open android/ in Android Studio)
```
CI does the same in `.github/workflows/android.yml` on every push to `main`, `android/**` and `feature/**`, and on pull requests.

## Google Play (when you are ready)
1. Create an **upload key** on your computer (keep the file and passwords private):
   `keytool -genkeypair -v -keystore upload.keystore -alias upload -keyalg RSA -keysize 4096 -validity 10000`
2. In GitHub → Settings → Secrets and variables → Actions, add:
   `ANDROID_UPLOAD_KEYSTORE_BASE64` (`base64 -w0 upload.keystore`), `ANDROID_UPLOAD_KEYSTORE_PASSWORD`,
   `ANDROID_UPLOAD_KEY_ALIAS` (`upload`), `ANDROID_UPLOAD_KEY_PASSWORD`.
3. Actions → android → **Run workflow**: the `aab` job builds `EasyRental-1.0.N.aab`, signed with your upload key.
   Upload it in Play Console and enable Play App Signing.
4. Play policy requirements still to do: **account deletion** (in the app and on a web page), a **privacy policy** URL,
   the **Data safety** form, store listing (Arabic and English).
5. A Supabase plan with backups (the free plan pauses inactive projects and has no backups).

## Security
* No secrets are in the app or the repository: only the public Supabase URL and publishable key (same as the website);
  all data access is enforced by the database (row-level security), also for Realtime.
* Session in Keystore-encrypted storage; Android backups disabled for the app.
* Cleartext (http) traffic and WebView debugging are disabled.
* Test signing key: GitHub Actions cache only (never committed); never use it for Google Play. Upload key: GitHub secrets only.
