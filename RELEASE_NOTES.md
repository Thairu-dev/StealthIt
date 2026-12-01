## 🚀 StealthIt v3.0.6-beta

Welcome to **StealthIt v3.0.6-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.6-beta
- **Removed Faint Dark Box Around Floating HUD:** Tightened `--shadow-overlay` so the transparent HUD's drop shadow never clips against the `BrowserWindow` bounds, eliminating the faint dark halo around the floating pill and expanded panel.

### ✨ Recent Highlights (v3.0.5-beta & Core)
- **Fixed Intermittent `fetch failed` & Stuttering Streams:** Switched AI provider requests to Electron's native Chromium network stack (`net.fetch`) with HTTP/2 multiplexing, Happy Eyeballs IPv4/IPv6 failover, 1-shot automatic retry on transient `503`/socket drops, and fuller error logging.
- **In-App Update Notifier:** Automatically checks GitHub Releases on launch and shows an **Update Available** pill & banner in the Dashboard (plus click-to-check on the version badge).
- **Faster Vision & Gemini Streaming:** **Fast Mode (Low Thinking)** for Google Gemini + optimized full-screen capture compression (`1440px` JPEG `80`, Saved Regions up to `1920px` JPEG `85`).
- **Unified Chat & Live Transcript Flow:** Live audio transcripts and AI responses flow together chronologically inside one screen-clamped scrollable feed with clean bubbles, 30s turn-merging, and seam deduplication — plus **In-HUD History & Resume**.
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`):** Hidden from taskbar and screen sharing (Zoom, Teams, Google Meet, Discord, OBS), plus **Ghost Click-Through Mode** (`Ctrl+Shift+T`) and **KaTeX Math Rendering**.
- **Dual-Channel Live Audio:** Deepgram Live, Groq Whisper (free tier), OpenAI Whisper, Google Gemini Audio, and Local Offline Whisper (`Systran/faster-whisper-base.en` default with CPU/GPU model selector & 1-click copy setup commands).

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.6-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.6-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
