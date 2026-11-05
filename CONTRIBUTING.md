# Contributing to CKast

Keep changes focused, preserve the trusted-local-network model, and include regression coverage for behavioral changes.

## Development setup

Install Node.js 20 or 22, then install the exact dependencies:

```powershell
cd pc-broadcaster
npm ci
```

FFmpeg, FFprobe, and MPV are also required for manual synchronized-playback testing. Samsung TV changes require Tizen development tooling and a configured development TV.

## Before submitting a change

From `pc-broadcaster`, run:

```powershell
npm test
npm run check
```

From the repository root, run:

```powershell
node tizen-web-vlc/test/verify-all.js
```

Do not commit generated `.wgt` packages, `node_modules`, build output, runtime subtitle files, logs, credentials, media libraries, or third-party runtime binaries.

## Pull requests

- Use a focused branch for each independent change.
- Explain the problem, solution, and verification performed.
- Avoid unrelated formatting or refactoring.
- Call out changes affecting TV installation, network behavior, FFmpeg/MPV requirements, or compatibility between PC and TV packages.
- Ensure GitHub Actions passes on Node.js 20 and 22.

Report security vulnerabilities according to [SECURITY.md](SECURITY.md), not through a public issue.
