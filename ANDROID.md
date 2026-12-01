# Easy Rental for Android

The Android app is the Easy Rental web app packaged with [Capacitor](https://capacitorjs.com) 8. It uses the same
Supabase backend, the same accounts and the same data as the website; every feature of the web app is available.

| | |
|---|---|
| App ID | `com.salamah.easyrental` (cannot be changed after a Google Play release) |
| Name | Easy Rental / إيزي رنتال (follows the phone's language) |
| Android | 7.0 or newer (minSdk 24); built for Android 16 (target/compile SDK 36), e.g. Galaxy S26 Ultra |
| Version | `1.0.<build number>`; each build installs over the previous one |

## Install the test APK on your phone (Galaxy S26 Ultra)
1. On GitHub open **Actions → android**, open the latest green run, and download the artifact
   **EasyRental-android-1.0.N** (a zip containing `EasyRental-1.0.N-test.apk`). On the phone you can do this in Chrome
   while signed in to GitHub.
2. Open the downloaded zip, tap the `.apk` file. Android asks to allow installing apps from this source
   (Chrome or "My Files"): allow it once, then tap **Install**.
3. Samsung may show "Unsafe app blocked" / Play Protect for apps not from the Play Store: choose **More details → Install anyway**.
   (Test builds are signed with a test key, not a Play Store key.)
4. Open **Easy Rental** and sign in with your usual account.

New builds install over the previous one (same test key), keeping you signed in.

## How the app differs from the website (native adapters, `js/native.js`)
| Feature | Website | Android app |
|---|---|---|
| PDF contracts, receipts, invoices, CSV exports, QR codes | downloaded by the browser | saved in the app and opened in the **Android share sheet** (Save to Files / Drive, WhatsApp, e-mail…) |
| Print (receipts, contracts, QR codes) | browser print | **Android print dialog** (any printer, or Save as PDF) |
| Links to maps, the booking page, photos, documents | new browser tab | in-app browser tab; WhatsApp links open the WhatsApp app, phone numbers open the dialer |
| Back button / gesture | — | closes the open dialog or menu first, then goes to the previous page, then minimises the app |
| E-mail links (confirm account, reset password), invite links, booking link, QR codes | website address | always the website address (`config.js → webUrl`), so they work for everyone |
| Offline cache | service worker | not used (the app ships its own files) |

Photos (inspections, documents) use the phone's camera or gallery through the normal file picker.
The layout is edge-to-edge (Android 15+): content stays clear of the status bar, camera cut-out and gesture bar.

## Build it yourself
```bash
npm ci
npm run build:android          # web files -> www/, then copied into android/
cd android && ./gradlew assembleDebug   # needs JDK 21 and the Android SDK (or open android/ in Android Studio)
```
CI does the same in `.github/workflows/android.yml` on every push to `main` and `android/**` and on pull requests.

## Security
* No secrets are in the app or the repository. The app contains only the public Supabase URL and publishable key
  (the same as the website); all data access is enforced by the database (row-level security).
* Android backups are disabled for the app, so the sign-in session is never copied to cloud backups or another device.
* Cleartext (http) traffic and WebView debugging are disabled in release-style builds.
* The test signing key lives only in the GitHub Actions cache. Anyone with write access to the repository's workflows
  could use it to sign a test build; it must never be used for Google Play.

## Before publishing on Google Play (manual steps)
1. **Upload key**: create a release keystore on your computer (keep it and its passwords private), add it to the
   repository's GitHub Actions secrets, and enable Play App Signing. (A release workflow can then build a signed `.aab`.)
2. **Account deletion** (Google Play policy for apps with accounts): an in-app way and a web page to request deletion.
3. **Privacy policy** page (a public URL) and the Play Console **Data safety** form.
4. **Supabase production plan** with backups (the free plan pauses inactive projects and has no backups).
5. Store listing: screenshots, feature graphic, short and full description (Arabic and English).
