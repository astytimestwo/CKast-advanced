# CKast desktop app: screens and states

Every screenshot here comes from the real Electron window (Electron 43, sandboxed renderer, real preload and IPC) running in demo mode, so the TV, MPV and the movies are made up. The films and their frames are fictional; the frames are drawn in `pc-broadcaster/renderer/demo/frames`.

Taken on Linux with:

```bash
cd pc-broadcaster
CKAST_DEMO=tour CKAST_DEMO_CAPTURE=../docs/ui npm start
CKAST_DEMO=tour CKAST_DEMO_SHOTS=tour CKAST_DEMO_CAPTURE=../docs/ui npm start
CKAST_DEMO=tour CKAST_DEMO_PLATFORM=win32 CKAST_DEMO_SHOTS=windows CKAST_DEMO_CAPTURE=../docs/ui npm start
```

The window is 1340 × 860, the default size. `1024x700/` holds the smallest size the window allows.

## Tonight

| Screenshot | State |
| --- | --- |
| [tonight-waiting.png](tonight-waiting.png) | No TV yet. The address to type into the TV if it asks; film leader in the strip |
| [tonight-connected.png](tonight-connected.png) | TV connected, no movie open; the lamp is lit on an empty frame |
| [tonight-playing.png](tonight-playing.png) | Playing, laptop copy found, lip sync +40 ms drawn to scale on the strip, English, English SDH and Hindi on the TV |
| [tonight-subtitles-sending.png](tonight-subtitles-sending.png) | A Hindi track travelling to the TV while English is already there |
| [tonight-picture-only-subtitles.png](tonight-picture-only-subtitles.png) | A 4K remux whose subtitles are only pictures (PGS): why nothing can be sent and what to save next to the movie |
| [tonight-no-matching-file.png](tonight-no-matching-file.png) | The TV plays a USB movie the laptop does not have |
| [tonight-two-laptop-copies.png](tonight-two-laptop-copies.png) | Two files in the movie folder could be the TV's movie, so CKast won't guess |
| [tonight-reconnecting.png](tonight-reconnecting.png) | The TV dropped off the Wi-Fi a moment ago |
| [tonight-missing-tools.png](tonight-missing-tools.png) | MPV, FFmpeg and FFprobe are not installed: the install command for the distribution |
| [tonight-keyboard-lip-sync.png](tonight-keyboard-lip-sync.png) | Keyboard: Tab to Later, then `]` twice moves the sound to +60 ms |
| [tonight-srt-sent.png](tonight-srt-sent.png) | An SRT sent by hand lands in the TV's subtitle menu |
| [port-8080-in-use.png](port-8080-in-use.png) | `./start-advanced.sh` is already running in a terminal |
| [port-8080-other-program.png](port-8080-other-program.png) | Some other program holds port 8080 |

## A movie night as it happens

The `tour` demo, captured as it runs: [1 waiting](tour-1-waiting.png), [2 the TV connects](tour-2-connected.png), [3 the movie opens and the laptop looks for its copy](tour-3-opening.png), [4 subtitles travel to the TV](tour-4-subtitles-travel.png), [5 all three landed](tour-5-subtitles-landed.png).

## Library

| Screenshot | State |
| --- | --- |
| [library.png](library.png) | The movie folder as a contact sheet: runtime, picture and bitrate |
| [library-play-from-usb.png](library-play-from-usb.png) | Only the movies over 25 Mbps, marked to play from USB |
| [library-movie-over-25-mbps.png](library-movie-over-25-mbps.png) | A 62 Mbps remux: why it plays from USB, its sound and its picture-only subtitles |
| [library-movie-streams.png](library-movie-streams.png) | A movie that streams from the laptop |
| [library-keyboard.png](library-keyboard.png) | Keyboard: `/` to search, arrow keys through the sheet |
| [library-empty.png](library-empty.png) | An empty movie folder |
| [library-missing-ffprobe.png](library-missing-ffprobe.png) | FFprobe is missing, so the movies can't be read |

## Wi-Fi check, Settings, Windows

| Screenshot | State |
| --- | --- |
| [wifi-check.png](wifi-check.png) | The address to open in the TV's browser |
| [wifi-check-testing.png](wifi-check-testing.png) | The TV is testing |
| [wifi-check-result.png](wifi-check-result.png) | "Your TV can stream about 31 Mbps", against the 25 Mbps limit |
| [settings.png](settings.png) | Movie folder, launch at sign-in (off), playback tools, network, keyboard, about |
| [settings-missing-tools.png](settings-missing-tools.png) | Playback tools missing, with the install command |
| [windows-first-run.png](windows-first-run.png) | Windows without its playback tools yet: CKast offers to install them |
| [windows-mirroring.png](windows-mirroring.png) | Mirroring, shown on Windows only |
| [windows-settings.png](windows-settings.png) | Settings on Windows: CKast's own checked MPV and FFmpeg |
| [1024x700/](1024x700) | Tonight, Library and Settings at the smallest window size |
