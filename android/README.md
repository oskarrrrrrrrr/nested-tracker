# Android app

The same pages as the website, plus a daily reminder and a Home Screen widget. GitHub builds it.

- **Reminder**: in the app, open Settings and set `reminder` to a time such as `20:00`. It only appears when a goal is still open.
- **Widget**: long-press the Home Screen, choose Widgets, then Nested tracker.
- **Home server**: Menu > Home server, then your `https://....ts.net` address. The app then syncs with the website. Without one, everything stays on the phone.

The widget and the reminder know what the app knew when it was last open.

## Signing key (once)
Android only installs an update signed with the same key, so make one key and keep it:

    keytool -genkeypair -v -keystore release.jks -alias nested-tracker -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Nested tracker"
    base64 -w0 release.jks > release.txt

In the repo on GitHub, open Settings > Secrets and variables > Actions and add:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE` | everything in `release.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | the password you chose |

Back up `release.jks` and the password somewhere safe, then delete `release.txt`. Never commit either file. If the key is lost, you have to uninstall the app before a new version can be installed, which deletes any data that is only on the phone.

After that, every change to the app makes a new `nested-tracker.apk` under Releases.
