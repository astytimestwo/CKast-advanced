# CKast-advanced: Samsung TV media player with the sound on your PC

Watch a film on your Samsung Tizen TV and hear it from the speakers or headphones on your PC, in sync. The TV plays the video from USB, a network share (SMB), a network address or the PC's own library. The PC plays the matching sound through MPV. You can also send an `.srt` subtitle file from the PC to the TV.

**Which CKast do I want?**

- **CKast-advanced** (this one): watch films, with the TV's own player and remote.
- **[CKast](https://github.com/astytimestwo/CKast):** show your Windows desktop on the TV. Simpler, and one thing only.

**Good to know first:** you need a Windows PC and a Samsung Tizen TV on the same network, and you build and sign the TV app yourself with Samsung's tools. Traffic between them isn't encrypted, so use it at home only. The TV player is built on [vlc-tizen-tv](https://github.com/PatrickSt1991/vlc-tizen-tv) (now called Tessel) and isn't made by VideoLAN.

## Components

- `pc-broadcaster/` — Node.js service (plus an Electron desktop app). It indexes local media and controls MPV for PC audio.
- `tizen-web-vlc/` — extended Tizen player for USB, SMB, and network media. Its CKast integration synchronizes locally played TV video with MPV audio on the PC through `/sync`.
- `start-advanced.bat` — starts the Node service directly on port 8080, with `D:\ckast_d` as the media folder. To use your own, change the `CKAST_MEDIA_DIR` line in that file.

## Requirements

- Windows 10 or later for the desktop application.
- Node.js 20 or 22 for development.
- A Samsung Tizen TV and PC on the same trusted LAN.
- Samsung's Tizen TV tooling or VS Code extension for building and signing TV packages.

The Electron application downloads checksum-pinned MPV and FFmpeg builds during its first-run setup. When running only `server.js`, provide MPV, FFmpeg, and FFprobe through the documented environment variables or expected local paths.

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

The default folder is `D:\ckast_d`, which you probably don't have. Set your own in the desktop app's settings, or with `CKAST_MEDIA_DIR` when starting the standalone service. Movies are discovered recursively. Posters and external subtitles are associated by filename stem.

## Send PC subtitles to the extended TV player

Start a movie in `tizen-web-vlc` and connect **PC Audio** in the TV settings.
For the batch-file workflow, start `start-advanced.bat`, then double-click
`open-subtitles.bat` (or visit http://127.0.0.1:8080/subtitles/). Choose an SRT
and press **Send to TV**. The page shows the VLC TV connection and movie, and
confirms delivery. The page is available only on the PC running the server;
you can close it after sending and continue using the TV remote normally.

Alternatively, in the desktop app, open **Now Playing → TV app subtitles → Choose SRT for TV…**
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

## Network and privacy

CKast is designed for a trusted local network. Its HTTP and WebSocket traffic is not encrypted or authenticated. The extended TV player's optional phone-to-TV URL feature uses `ntfy.sh`; do not use it to transmit private URLs or credentials.

See [SECURITY.md](SECURITY.md) for the trust boundary and private vulnerability reporting instructions.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. CKast is distributed under the [MIT License](LICENSE). The extended TV player contains MIT-licensed upstream work; attribution is recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
