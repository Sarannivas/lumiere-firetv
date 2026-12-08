# Installing Lumière (formerly Streamio) on the Fire TV Stick HD (Vega OS)

The install file is `dist/streamio_armv7.vpkg`. It can only be installed with Amazon's `vega` tool,
which is set up inside WSL Ubuntu on this PC. The stick and the PC must be on the same Wi-Fi.

Status: installed and running on the stick (2026-11-14). See `STATUS.md` for what has been tested.

**The PC (192.168.1.48) must be on while watching.** Its Stremio streaming server starts by itself when the PC boots, before anyone signs in (a Windows scheduled task "Lumiere - Stremio server" running as SYSTEM, installed with `tools/pc/install-boot-task.ps1` as administrator; undo with the same script and `-Remove`). You do not need to open the Stremio app. If you do open it, close it again when done so it does not compete with the background server.
server for torrents, for MKV files and for files with Dolby audio.

## One-time setup

### 1. Check the stick

**Settings > My Fire TV > About**: it must be the Fire TV Stick HD (2026) running Vega OS.
The 2024 Stick HD runs Fire OS and cannot install this file.

### 2. Open the Linux terminal on the PC

In Windows, open PowerShell and run:

    wsl -d Ubuntu-24.04

### 3. Sign in with your Amazon Developer account (free: https://developer.amazon.com)

    bash ~/vk.sh vega devmode login

(`vk.sh` gives the tool a place to store the login; plain `vega devmode login` fails in WSL.
Use `bash ~/vk.sh vega devmode enable-device --code ...` in step 4 for the same reason.)

It prints a web address. Open it in your browser and sign in yourself.

### 4. Turn on Developer Mode on the stick

1. **Settings > My Fire TV > About**, highlight the device name, press the centre button 7 times.
2. Go back, open **Developer Options > Developer Mode > Continue**. The TV shows a 6-digit code (valid 5 minutes).
3. On the PC:

       vega devmode enable-device --code 123456

4. The stick reboots.

### 5. Switch the stick to Wi-Fi connection mode

**Settings > My Fire TV > Developer Options > Connection Mode > TCP/IP > Use standard port 5555 > Continue.**
The stick reboots again. Note its IP address from **Settings > My Fire TV > About > Network**.

## Install the app

    bash /mnt/f/Streamio/stremio-vega/tools/wsl/03-install-on-stick.sh 192.168.1.50

(use your stick's IP address). The app opens on the TV and stays in the stick's app list.

## Rebuild after changing the interface

    bash /mnt/f/Streamio/stremio-vega/tools/wsl/02-build.sh

## Using the app

- **Sign in:** Settings > Sign in with a code, then open the shown link on your phone.
- **Streaming server:** preset to this PC, `http://192.168.1.48:11470`. If the PC's address changes,
  the app now searches the home network for it automatically (2026-12-01). To stop the address
  changing, reserve it for the PC in your router (often called "DHCP reservation").
- **Remote:** arrows move, centre button selects, Back goes back. Left from the first card (or Back) opens the menu on the left.
- **Play on a title page** starts the same source as last time straight away; **Streams** opens the full list.
- **Player:** centre = play/pause, left/right = seek 10 s, Back = stop. Press Down for the buttons
  (Episodes, Next Episode, Audio & Subtitles, Speed); Up or Back leaves them.
- **Audio & Subtitles menu:** first column is the audio language; then pick a subtitle language and one of its choices. The last column changes timing
  (if the text is early or late), size and position.
- **Streams:** the chips above the list filter by resolution; the choice is remembered.
- **Anime tab:** anime from Kitsu (trending, airing, popular, movies, by genre). Streams come from your addons (Torrentio supports anime).
- **My List:** the "My List" button on a title page adds or removes it. The My List page groups titles into Movies, Shows and Anime. The list is kept on the stick (your Stremio library titles also show; removing one here hides it here only).
- **Continue Watching:** open the title and press "Remove from Continue Watching". It comes back if you watch it again.

## If something goes wrong

- Black or blank screen: run `vega device start-log-stream` and send the output.
- A stream doesn't start, or shows a format message: check the Stremio app is open on the PC, then try again or pick another stream.
- The app does not open: the stick may be asleep. Turn the TV on and press Home on the remote first.
- The app may stop working if Developer Mode is turned off or after a Fire TV system update. Reinstall with the command above.
