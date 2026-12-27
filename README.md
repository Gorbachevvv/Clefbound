<p align="center">
  <img src="assets/mark.svg" width="88" alt="">
</p>
<h1 align="center">Clefbound</h1>
<p align="center">Practice piano with your own MIDI files, animated hands and a scrolling score.</p>
<p align="center">
  <a href="https://github.com/Gorbachevvv/Clefbound/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Gorbachevvv/Clefbound?color=45745b"></a>
  <a href="https://github.com/Gorbachevvv/Clefbound/actions/workflows/ci.yml"><img alt="Desktop CI" src="https://github.com/Gorbachevvv/Clefbound/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="GPL v3" src="https://img.shields.io/badge/license-GPLv3-blue"></a>
</p>
<p align="center">
  <a href="https://github.com/Gorbachevvv/Clefbound/releases/latest"><strong>Download</strong></a> ·
  <a href="#first-lesson">First lesson</a> ·
  <a href="https://github.com/Gorbachevvv/Clefbound/issues">Report an issue</a>
</p>

![Green and blue notes converge above the keyboard as two 3D hands demonstrate the fingering](docs/screenshots/fingering.png)

## First lesson

Open **Two lines** or drop a MIDI file into Clefbound. Connect a MIDI keyboard or play the on-screen keys with your mouse.

1. **Demo** shows where each finger goes. Slow down or loop a few bars.
2. **Practice** waits for you to play the right notes. Start with one hand, then choose **Hands together**.
3. **In time** keeps the beat and shows which notes you played early, late or missed.

Press **S** to show the score. Click a note to jump to it, or pause and select a falling note to change its fingering.

![The score follows the highlighted bar in Two lines above a color-coded piano roll](docs/screenshots/score.png)

## Install

Choose a package from [Releases](https://github.com/Gorbachevvv/Clefbound/releases). The first release, 1.5.0, is Windows-only.

| Platform | Package |
| --- | --- |
| Windows x64 | Setup `.exe` or portable `.zip` · [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) required |
| Ubuntu 24.04 x64 | `.deb` |
| macOS 13+ | Universal `.dmg` for Apple silicon and Intel · not notarized |

Lessons work offline in 11 languages. Your files and practice history stay on your computer. The built-in piano works on all platforms. ASIO and VST3 hosting are available on Windows.

## Build from source

Install [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), stable Rust and Node.js 24. On Linux, also install `libasound2-dev`.

```sh
npm ci
npm run tauri -- dev
```

[GPLv3](LICENSE) · [Third-party notices](src-tauri/resources/ThirdParty.txt)
