# Streamio for Vega OS: status

Last updated: 2026-11-14

## What it is

A custom TV interface (`web/`) that talks to the Stremio API and addons directly, wrapped in a Vega
WebView app (`vega-shell/`). Video is played by Vega's native player, not the web view.

## Working on the stick (Fire TV Stick HD, Vega OS 2.0, 192.168.1.47)

Tested by automatic runs on the stick (remote keys injected, results reported back to the PC):

- App installs, launches, stays running; remote keys reach the interface
- Sign-in with a Stremio link code (confirmed by the user)
- Native player: play, pause, seek, Back, resume position
- Direct playback: MP4 with H.264 or HEVC video and AAC audio (single audio track)
- Converted playback through the PC's Stremio server (HLS): MKV, files with Dolby AC-3 / E-AC-3
  audio, files with several audio languages. Video is passed through, audio becomes AAC stereo.
- Audio language choice: the player restarts at the same position with the other language; the
  choice is remembered for the next video
- Built-in (embedded) text subtitles: chosen from the Subtitles menu, loaded around the current
  position, follow seeks; the language is remembered and switched on automatically next time
- Playback speed (1.25x measured)
- A real torrent ("The Kid", 1921, public domain) through the PC's Stremio server

Checked in the desktop preview only (same web code, not run on the stick):

- Stream page: episode description on the left, all streams on the right (no 40-per-addon cut),
  resolution filter (All / 4K / 1080p / 720p / SD / Other), remembered
- "See all" card at the end of each row, opening that category with more loaded while scrolling
- Episode cards with a red watched line and a "Watched" badge; per-episode resume
- Player menus: subtitles (language, choice, delay, size, position), audio, speed, episodes,
  next-episode button and prompt; addon subtitles list (OpenSubtitles)
- When an episode ends: next episode from the same addon and stream group, else the stream list

## Findings that shaped the design

- The stick's web view cannot decode MKV or Dolby audio, so playback moved to the native player
  (`@amazon-devices/react-native-w3cmedia`, `Video` component, URL mode).
- Vega blocks all plain-http traffic unless `manifest.toml` has
  `[network-traffic-policy.cleartext] allowed-domains = ["*"]` (added by `02-build.sh`).
- Stremio's link service returns HTTP 500 to pages with Origin "null" (locally loaded pages), so
  sign-in requests go through the native shell. Requests to http addresses do too.
- Native player limits: Dolby audio never starts (audio sink cannot link); seeking fails in a
  directly played MKV; seeking works in MP4 and in HLS; its audio track list is empty for HLS.
- The player downloads every subtitle track of the server's HLS playlist at once, and the server
  answers HTTP 500 to simultaneous subtitle requests, which stalls playback for any file with two
  or more text subtitle tracks. So the app writes its own playlist (video + the chosen audio track,
  no subtitles) to `/tmp/playN.m3u8` with `@amazon-devices/kepler-file-system` and plays that
  file. The player accepts http, https and file addresses, not `data:`.
- Subtitles are drawn by the app. Embedded ones come from the server as 10-second WebVTT pieces
  (`/hlsv2/<id>/subtitle<N>/segment<M>.vtt`), fetched one at a time; addon subtitles are converted
  by the server (`/subtitles.vtt?from=`).
- A converted stream must be moved to the resume position after its length is known (first time
  update), not at "loaded metadata".
- The web app owns all player menu logic and sends the shell a small description of what to draw
  (`t: 'pui'`), so the same logic runs in the desktop preview.
- The stick's screensaver backgrounds the app when idle; a sleeping stick refuses to launch apps
  ("display server not available") until the TV is on.
- The stick's screenshot tool (`gwsi-tool-screenshooter2`) captures only Fire TV's own layer.
- The Vega Virtual Device boots in WSL but refuses WebView apps on x86.

## Not done or not tested

- How the native player overlay looks on the TV (menus, subtitle text, loading spinner): the code
  runs, but nobody has looked at it yet
- Streams from the user's own addons, next-episode and episode switching on the stick
- TV keyboard and voice typing in Search: the search box is a real text field, untested on the stick
- Audio boost: not available. The native player's volume stops at 100% and the server has no gain option
- Alexa voice search for the app's catalogue: needs Amazon's catalogue integration, not possible for a sideloaded app
- Picture-based subtitles (PGS, DVD) are hidden from the menu; ASS styling is dropped
- Watched state is kept on the stick only; it is not written back to the Stremio account
- DTS audio, AV1, 4K files, long sessions, memory use
- Without the PC's Stremio app running: torrents don't work, MKV plays without seeking, Dolby
  files don't play, no embedded subtitles or audio choice
- Releasing the player when the app is sent to the background
- Whether the app survives Developer Mode being turned off or a Fire TV update

## Build environment

- WSL2 Ubuntu 24.04 on this PC, user `dev`, Vega SDK 2.0.13986 in `~/vega`, project in `~/work/streamio`
- `tools/wsl/02-build.sh` builds, `deploy.sh` builds + installs + launches
- `vega devmode` needs a keyring in WSL: run it through `tools/wsl/vk.sh`
- Device log: `vega exec vda shell 'loggingctl log -f'`; key presses: `inputd-cli button_press KEY_UP`
- `tools/wsl/sync.sh` copies the scripts into the Linux home folder; `playtest.sh` relaunches the app and
  presses keys; `medialog.sh` does the same and saves the stick log; `errlog.sh` / `srclog.sh` filter it

## Development aids (`web/config.js`)

- `STREAMIO_TEST_MEDIA`: address of `node tools/serve.js testmedia 8091`. While set, the app sends
  diagnostic lines (device info, stream format decisions, player errors) to `tools/received.log` on the PC.
- `STREAMIO_AUTOTEST`: play every test file at startup (`tools/wsl/autotest.sh`)
- `STREAMIO_TEST_PLAY`: play one address at startup (`tools/wsl/playtest.sh` then presses keys).
  `testmedia/multi5.mkv` has two audio languages and three subtitle tracks.

## 2026-12-01: streams stopped working, player fixes

- Cause: the PC's address changed from 192.168.1.44 to 192.168.1.48 and the Stremio app was closed,
  so every stream failed. The app now checks the server before playing and, if it doesn't answer,
  searches the home network (port 11470) and saves the new address. Tested on the stick: found .48 by itself.
- Seeking: presses close together now add up into one jump (3 presses = 30 s). Tested on the stick.
- A converted stream that is slow to start (slow torrent) is no longer closed with a misleading
  "format" message after 20 s; it shows "Still loading" and keeps waiting.
- Built-in subtitles: each failed 10-second piece is retried up to 5 times (before: retries stopped
  for the whole episode after 6 failures). Tested on the stick.
- Torrent format check is tried twice before giving up.
- Tested on the stick: "The Kid" torrent plays and stops with Back; multi5.mkv plays converted with subtitles.
  Not tested this round: a real series episode, next episode, audio switch.

## 2026-12-01: renamed Lumière, Netflix-style screens

- Name "Lumière" on the Fire TV home screen, launcher icon and in-app logo (brand/, rendered by tools/brand.sh;
  icon is brand/icon.png, 512x512, declared in the manifest). Package id unchanged, so sign-in and progress stay.
- Start screen with the logo; menu rail on the left; Home/Shows/Movies show a large backdrop that follows the
  focused title, rows slide into place; title page with seasons and episode list; "Play" reuses the last source.
- Player: red progress bar, time left, one "Audio & Subtitles" menu, "Next Episode in N s" card,
  "You're watching" screen after 5 s of pause; overlay redraws once a second; pages behind the player hidden.
- Streams that are not torrents no longer wait for the PC server search (max 3 s); with the PC off the
  format check is skipped.
- Tested in the desktop preview (screens, menus, player overlay). On the stick: installs as "Lumière", starts,
  remote navigation without script errors, test clip plays. Not seen on the projector yet.
- One "Invalid manifest" failure seen right after an install; now each play uses a new playlist file and retries once.

## 2026-12-08: PC server starts at boot

- Windows scheduled task "Lumiere - Stremio server" (tools/pc/install-boot-task.ps1) starts Stremio's
  streaming server at boot as the SYSTEM account, before anyone signs in. The sign-in launcher was removed.
- Confirmed by the user: after a restart, without signing in, Lumière on the stick plays.
