<p align="center"><img src="brand/logo.png" alt="Lumière" width="360"></p>

# Lumière

A personal, sideloaded movie and TV app for the **Amazon Fire TV Stick HD (2026, Vega OS 2.0)**.
It uses a Stremio account and Stremio addons, with a remote-friendly interface in the style of Netflix.

*Lumière* is French for "light", and a nod to the Lumière brothers, who invented cinema.

> **Unofficial.** This project is not affiliated with Stremio or Amazon. It hosts no media and has
> no built-in sources. What it can play depends on the addons you install in your own Stremio
> account. Only watch content you have the right to watch.

## Why it exists

Fire TV devices running **Vega OS** can't run Android apps, so the Stremio Android app doesn't work there.
Vega apps are written in React Native, and can include web views. Lumière is a small app for Vega that
brings Stremio to the stick.

## Features

- **Home, Shows, Movies and Anime pages.** Each has a large backdrop that follows the focused title, plus
  rows of posters. Anime comes from the Kitsu catalogue.
- **Title page** with logo, rating, cast, seasons and episode list. It has these buttons:
  - **Play** or **Resume**, which reuses the source you picked last time.
  - **Streams**, the full list of sources, with resolution filters.
  - **My List**.
  - **Remove from Continue Watching**.
- **My List**, grouped into Movies, Shows and Anime.
- **Continue Watching** and resume from where you stopped.
- **Player:**
  - Red progress bar and time left.
  - 10-second seeking. Quick presses add up into one jump.
  - One combined **Audio & Subtitles** menu: audio language, subtitles, subtitle timing, size and position.
  - Playback speed.
  - Episode list and a "Next episode in N s" prompt.
  - A "You're watching" screen when paused.
- **Sign in with a code** shown on the TV and opened on your phone. Your library and addons come from your
  Stremio account.
- **Finds the PC's streaming server by itself** if its address on the home network changes.
- Built to be used **only with the remote**: arrows, centre button and Back.

## How it works

```
Fire TV Stick (Vega OS)                          Home PC (Windows)
┌──────────────────────────────────────┐         ┌───────────────────────────────┐
│ Vega app (React Native shell)        │         │ Stremio streaming server      │
│  ├─ WebView: Lumière UI  (web/)      │  Wi-Fi  │ :11470, started at boot by a  │
│  │    talks to Stremio API + addons  │ ──────▶ │ scheduled task (tools/pc/)    │
│  └─ Native video player              │         │  • torrents                   │
│       (vega-shell/PlayerView.tsx)    │ ◀────── │  • converts MKV / Dolby audio │
└──────────────────────────────────────┘  HLS    │    to HLS the stick can play  │
                                                 └───────────────────────────────┘
```

- **`web/`** is the whole interface, in plain JavaScript, HTML and CSS with no framework. It talks directly
  to the Stremio API and to addons, and handles focus and navigation for the remote.
- **`vega-shell/`** holds the React Native side. It hosts the web view, passes network requests for the
  web view, and plays video with Vega's native player (`@amazon-devices/react-native-w3cmedia`).
  - The web view can't decode MKV or Dolby audio, which is why video goes to the native player.
  - The player controls are drawn natively, but the web app decides what they show.
- **The Stremio streaming server on a PC** handles what the stick can't do by itself:
  - torrents
  - seeking in MKV files
  - Dolby audio
  - embedded subtitles
  - choosing the audio language

  The app builds its own HLS playlist from the server's output and draws subtitles itself.
  Direct HTTP and debrid streams play without the PC.

More background, including what was tested and what doesn't work yet, is in [STATUS.md](STATUS.md).

## Repository layout

| Path | What it is |
|---|---|
| `web/` | The TV interface (`app.js`, `styles.css`, `index.html`). `config.js` holds the default server address and test switches |
| `vega-shell/` | `App.tsx` (web view host and bridge) and `PlayerView.tsx` (native player and its controls) |
| `brand/` | Logo and launcher icon (HTML sources and rendered PNGs) |
| `tools/wsl/` | Build, install and debugging scripts, run in WSL Ubuntu with the Vega SDK |
| `tools/pc/` | Windows scripts that start Stremio's streaming server at boot |
| `tools/serve.js` | Small test media server with HTTP Range support, which also collects the app's diagnostic logs |

## Building and installing

You need:

- A Fire TV device running Vega OS, with Developer Mode on.
- An Amazon Developer account, which is free.
- The Vega SDK inside WSL2 Ubuntu (or native Ubuntu).
- The Stremio desktop app on a PC on the same Wi-Fi, for torrents and format conversion.

[INSTALL.md](INSTALL.md) has the step-by-step setup. The main steps are:

1. Create a project from the Vega SDK's `vegaWebview` template in `~/work/streamio`.
2. Run `tools/wsl/02-build.sh`. It copies `web/`, `vega-shell/` and the icon into the project, patches
   `manifest.toml`, and builds the `.vpkg` packages.
3. Run `tools/wsl/03-install-on-stick.sh <stick-ip>` to install the build on the stick and open it.
4. On the PC, run `tools/pc/install-boot-task.ps1` as administrator. Stremio's streaming server then
   starts whenever the PC boots, with no sign-in needed.

Before building, set `STREAMIO_DEFAULT_SERVER` in `web/config.js` to your own PC's address. The app also
searches the local network when that address doesn't answer.

## Limitations

- Sideloaded apps can stop working if Developer Mode is turned off or after a Fire TV system update.
- Without the PC, torrents don't play, and neither do files that need converting.
- Picture-based subtitles (PGS, DVD) are hidden, and ASS styling is dropped.
- Watched state and My List are stored on the stick, not synced back to the Stremio account.
