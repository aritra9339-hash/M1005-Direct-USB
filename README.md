# M1005 Direct

Native macOS desktop application built with **Tauri v2 (Rust)** and **React / Tailwind CSS** for direct USB printing and scanning with the **HP LaserJet M1005 MFP** (`0x03f0:0x3b17`), bypassing macOS CUPS and native print/scan services.

## Project Structure

```text
.
├── .github/workflows/release.yml
├── index.html
├── package.json
├── src/
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── assets/images/
│   ├── components/
│   │   ├── PageInspectorModal.tsx
│   │   └── PrintWorkspace.tsx
│   ├── lib/
│   │   ├── pclProcessor.ts
│   │   └── tauriBridge.ts
│   └── types/
│       └── device.ts
└── src-tauri/
    ├── Cargo.toml
    ├── Entitlements.plist
    ├── build.rs
    ├── tauri.conf.json
    ├── capabilities/default.json
    ├── icons/
    └── src/
        ├── lib.rs
        ├── main.rs
        ├── m1005_scanner.rs
        ├── pcl_printer.rs
        └── usb_monitor.rs
```

## Key Features

- **Real-Time USB Hot-Plugging (`usb_monitor.rs`)**: Monitors `VID 0x03f0 / PID 0x3b17` via `rusb` / IOKit callbacks and updates the **Printer Ready** / **Disconnected** status badge automatically.
- **Direct USB ZjStream/XQX Engine (`pcl_printer.rs`)**: Parses PDFs (native macOS CoreGraphics `CGPDFDocument` at full 300/600 DPI) and images, handles **Copies**, **Grayscale**, **Resolution** (`300`/`600 DPI`), **Paper Size** (`A4`/`Letter`), and **Custom Pages** (`All` vs `Custom` checkboxes & ranges), then writes raw JBIG1/XQX streams directly to USB.
- **Xerox Tone & Live Sheet Preview**: Adjust **Toner Darkness**, **Contrast**, **Brightness**, **Page Scale (%)**, **Orientation** (`Portrait`/`Landscape`), and **N-Up Layout** (`1-up`, `2x1`, `2x2`, `3x3`, `3x4`) with live A4/Letter sheet boundary & printable margin preview. Supports PDFs, PNG/JPEG/WebP/GIF/BMP images, and `.txt`, `.md`, `.csv`, `.json`, `.html`, `.rtf` documents.
- **Direct USB Flatbed Scanner (`m1005_scanner.rs`)**: Dedicated **Scan** tab capturing images directly into the local workspace with **Save PNG**, **Save PDF**, and **Print Copy**.
- **Built-in Tauri v2 Auto-Updater & GitHub Releases CI**: Uses `tauri-plugin-updater` + `.github/workflows/release.yml` for automated Apple Silicon (`aarch64-apple-darwin`) and Intel (`x86_64-apple-darwin`) builds.

## Local macOS Setup & Development

```bash
# 1. Install system dependencies
brew install libusb pkg-config
cargo install tauri-cli --version "^2"

# 2. Install frontend dependencies
npm install

# 3. Run in development mode
cargo tauri dev

# 4. Build macOS .app / .dmg bundle locally
cargo tauri build
```

## Auto-Updater & GitHub Release Setup

1. **Generate signing keys once on your Mac** (never commit the private key):
   ```bash
   cargo tauri signer generate -w ~/.tauri/m1005-direct.key
   ```
2. **Update `src-tauri/tauri.conf.json`**:
   - Replace `YOUR_GITHUB_USERNAME/YOUR_REPO_NAME` in `plugins.updater.endpoints` with your GitHub repository path.
   - Paste the generated `.key.pub` public key string into `plugins.updater.pubkey`.
3. **Add GitHub Repository Secrets** (`Settings -> Secrets and variables -> Actions`):
   - `TAURI_SIGNING_PRIVATE_KEY`: contents of `~/.tauri/m1005-direct.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password you chose (if any)
4. **Push to GitHub & Publish a Release**:
   ```bash
   git init
   git add .
   git commit -m "feat: Xerox sheet controls, document support, updater & CI"
   git branch -M main
   git remote add origin https://github.com/<USERNAME>/<REPO>.git
   git push -u origin main

   # Trigger signed GitHub Release + updater latest.json
   git tag v1.0.1
   git push origin v1.0.1
   ```
