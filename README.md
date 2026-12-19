# CKast

CKast is a local-network media system for Samsung Tizen TVs. The TV plays the video in an extended media player while the PC plays the matching audio through MPV, kept in sync over the LAN.

## Components

- `pc-broadcaster/` — Node.js service plus the CKast desktop app (Electron, Windows and Linux). It indexes local media and controls MPV for PC audio.
- `tizen-web-vlc/` — extended Tizen player for USB, SMB, and network media. Its CKast integration synchronizes locally played TV video with MPV audio on the PC through `/sync`.
- `start-advanced.bat` (Windows) and `start-advanced.sh` (Linux) — start the Node service directly on port 8080. The default media directory is `D:\ckast_d` on Windows and `~/Videos/CKast` on Linux.

## Requirements

- Windows 10 or later, or Linux. The desktop app and playing movies in sync work on both; desktop mirroring is Windows-only.
- Node.js 20 or 22 for development.
- A Samsung Tizen TV and PC on the same trusted LAN.
- Samsung's Tizen TV tooling or VS Code extension for building and signing TV packages.

On Windows the desktop app downloads checksum-pinned MPV and FFmpeg builds during its first-run setup. On Linux it uses the MPV, FFmpeg and FFprobe installed on the system and shows the install command if one is missing. When running only `server.js`, provide MPV, FFmpeg, and FFprobe through the documented environment variables or expected local paths.

## Linux

Install Node.js 20 or newer, then MPV and FFmpeg from your distribution. On Ubuntu or Debian:

```bash
sudo apt install mpv ffmpeg
```

Put movies in `~/Videos/CKast` and start the service:

```bash
./start-advanced.sh
```

To use another folder, set `CKAST_MEDIA_DIR`:

```bash
CKAST_MEDIA_DIR=/path/to/movies ./start-advanced.sh
```

The first start installs the Node packages. The script prints the laptop's addresses; enter the one on your home network in the TV app's settings if the TV does not find the laptop by itself. If a firewall is on, allow TCP port 8080 from your local network. `./open-subtitles.sh` opens the subtitle picker. Settings are kept in `~/.config/CKast` and the cache in `~/.cache/CKast`.

Or use the desktop app instead of the script (it runs the same service):

```bash
cd pc-broadcaster
npm ci
npm start
```

Run one or the other: both need port 8080, the only port the TV looks on. If `./start-advanced.sh` is still running, the app says so and offers to try again once you stop it with Ctrl+C. Launch at sign-in is off unless you turn it on in Settings.

## Desktop development

Install the exact dependencies and run the checks:

```powershell
cd pc-broadcaster
npm ci
npm test
npm run check
```

Start the Electron application:

```powershell
npm start
```

Or start only the local service:

```powershell
npm run start:service
```

### Demo mode and screenshots

The desktop app can run on made-up data, with no TV, MPV or port 8080:

```bash
npm run demo                              # a 13-second movie night: waiting, connected, playing, subtitles landing
CKAST_DEMO=picture-only npm start         # one state; see renderer/demo/demoEngine.mjs for all of them
npm run demo:browser                      # the same window in a browser: http://127.0.0.1:5173/?demo=tour
CKAST_DEMO=tour CKAST_DEMO_CAPTURE=../docs/ui npm start   # screenshot every state into docs/ui
```

The screenshots in [docs/ui](docs/ui/README.md) were taken this way.

The service listens on all local interfaces at port 8080. Do not expose it to the public internet.

## Extended TV player

Open `tizen-web-vlc/` as the Tizen project root. It supports USB files, SMB shares, network URLs, AVPlay, subtitles, and PC-audio synchronization.

To package an unsigned widget from a Bash environment:

```bash
bash tizen-web-vlc/build.sh
```

The output is written under `dist/`. Sign it with your own Samsung certificate before installation. Run its receiver verification with:

```powershell
node tizen-web-vlc/test/verify-all.js
```

SMB credentials are stored unencrypted in the TV application's local storage. Prefer a dedicated read-only account.

## Media library

The default library is `D:\ckast_d` on Windows and `~/Videos/CKast` on Linux. It may be changed in the desktop application's settings or with `CKAST_MEDIA_DIR` when starting the standalone service. Movies are discovered recursively. Posters and external subtitles are associated by filename stem.

## Network and privacy

CKast is designed for a trusted local network. Its HTTP and WebSocket traffic is not encrypted or authenticated. The extended TV player's optional phone-to-TV URL feature uses `ntfy.sh`; do not use it to transmit private URLs or credentials.

See [SECURITY.md](SECURITY.md) for the trust boundary and private vulnerability reporting instructions.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. CKast is distributed under the [MIT License](LICENSE). The extended TV player contains MIT-licensed upstream work; attribution is recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).


## Send PC subtitles to the extended TV player

Start a movie in `tizen-web-vlc` and connect **PC Audio** in the TV settings.
Without the desktop app, run `start-advanced.bat`, then double-click
`open-subtitles.bat` (on Linux, the `.sh` versions of both; or visit http://127.0.0.1:8080/subtitles/). Choose an SRT
and press **Send to TV**. The page shows the VLC TV connection and movie, and
confirms delivery. The page is available only on the PC running the server;
you can close it after sending and continue using the TV remote normally.

Alternatively, in the desktop app, open **Tonight → Subtitles on the TV → Send an SRT…**
and select a local `.srt` file. The desktop confirms the filename and cue count
only after the TV loads it. A matching PC audio file is not required for subtitle
transfer, but the PC Audio connection must be established.

The TV uses its existing subtitle overlay, timing, and appearance settings.
The track appears as **PC: filename.srt** in the TV subtitle menu; select **Off**
to hide it or select the track again to restore it. Selecting another SRT replaces
the PC track. Subtitles apply to the current movie only. UTF-8 and BOM-marked
UTF-16 files up to 2 MB are supported. No subtitle burn-in is used for this feature.
Update both the desktop app and the extended TV package to use this workflow.

Playback commands now carry revisions, are acknowledged after MPV succeeds, and
retry after failures or reconnects. Paused telemetry carries the current intent,
so a lost Pause is recovered without allowing an older sample to override Play.


On the local subtitle page, use **Earlier −0.1 s**, **Later +0.1 s**, or enter
an exact delay and click **Apply delay**. Positive seconds show subtitles later;
negative seconds show them earlier (range: −60 to +60 seconds). **Reset** returns
to zero. Send an SRT first. Adjustments affect that PC subtitle track only and
reset when a new SRT or movie is opened. The TV package must also be updated.
