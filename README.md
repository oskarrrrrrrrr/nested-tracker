# Nested tracker

A bare spreadsheet whose cells can hold whole spreadsheets, with templates, text files and streaks for habits.

| Folder | What's in it |
|---|---|
| `app/` | The app itself: plain HTML, CSS and JavaScript, no build step |
| `server/` | The home server that stores the data and syncs devices |
| `deploy/` | How to run the server, and `compose.yaml` |
| `android/` | The Android app: the same pages, with a reminder and a widget |
| `tests/` | Engine, browser, sync and server checks |

## Try it
    npm run build:server
    DATA_DIR=./data node dist/server.js set-password
    DATA_DIR=./data node dist/server.js

Then open http://localhost:3000.

## Test it
    npm ci
    npm test

The browser checks use Google Chrome. Set `CHROME` if it isn't at `/usr/bin/google-chrome`.

## What GitHub does
Every push runs all the checks. If they pass on `main`, the server image is built, started once to make sure it answers, and released to `ghcr.io`. The Android app is built, tried on an emulated phone and released as an APK.
