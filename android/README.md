# Jarvis for Android TV

This folder contains the standalone Kotlin & Jetpack Compose Android TV project for **Jarvis**.

## Download the compiled APK from GitHub
1. Sync this repository to GitHub using the **GitHub** panel.
2. Open your repository on GitHub and click the **Actions** tab.
3. Select the **Build Jarvis Android TV APK** workflow (or click **Run workflow** if it hasn't started yet).
4. Once it completes, download **jarvis-android-tv-apk** under **Artifacts** and unzip it to get `app-debug.apk`.
5. Install `app-debug.apk` on your Android TV via `adb install app-debug.apk` or a sideload installer.

## Backend URL
By default, `app/build.gradle.kts` points at your shared Jarvis web app URL. You can override it when building locally or in CI with:

```bash
gradle assembleDebug -PBACKEND_BASE_URL=https://your-live-jarvis-url
```
