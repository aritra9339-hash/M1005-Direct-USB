# M1005 Direct

Native macOS desktop app built with **Tauri v2 (Rust)** and **React / Tailwind CSS** for direct USB printing and scanning on the **HP LaserJet M1005 MFP** (`0x03f0:0x3b17`), bypassing macOS CUPS.

## Features

- **Direct USB Print (`pcl_printer.rs`)**: Real-time USB hot-plug detection (`usb_monitor.rs`), native macOS CoreGraphics PDF rendering, JBIG1/XQX raster streaming, 300/600 DPI, A4/Letter, Grayscale, Copies, and Custom page selection (unchecked by default).
- **Free-form Sheet Layout & Xerox Controls**: Drag, overlap, resize (8 handles with aspect-ratio lock), rotate, layer, and snap pages/images onto A4/Letter sheets with N-up starting presets (`1-up`, `2×1`, `2×2`, `3×3`, `3×4`), **Reset Grid**, **Fit to Page**, **Toner Darkness / Contrast / Brightness**, **Add Image**, **Save PDF**, and coordinate-matched print output.
- **Direct USB Scan (`m1005_scanner.rs`)**: Capture flatbed scans directly into the local workspace with PNG/PDF export and **Print Copy**.
- **Auto-Updater & Releases**: Signed macOS Apple Silicon (`aarch64-apple-darwin`) and Intel (`x86_64-apple-darwin`) builds via `tauri-plugin-updater` and `.github/workflows/release.yml`.

## Local macOS Setup

```bash
brew install libusb pkg-config
cargo install tauri-cli --version "^2"
bun install
cargo tauri dev     # development
cargo tauri build   # production .app / .dmg
```

## GitHub Releases & Updater

- Updater endpoint in `src-tauri/tauri.conf.json`: `https://github.com/aritra9339-hash/M1005-Direct-USB/releases/latest/download/latest.json`
- Required GitHub Actions secrets (`Settings → Secrets and variables → Actions`):
  - `TAURI_SIGNING_PRIVATE_KEY`
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (if set)
- Pushing to `main`/`master` runs `.github/workflows/release.yml` (using `bun.lock` + Node 22) to bump the version, tag the release, and publish signed macOS artifacts with `latest.json`.
