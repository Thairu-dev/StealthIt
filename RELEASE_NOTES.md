## 🚀 StealthIt v3.0.8-beta

Welcome to **StealthIt v3.0.8-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.8-beta
- **Direct In-App Update Downloads (No Blank Browser Tab):** Clicking **Download Installer** now streams the release `.exe` directly inside StealthIt with live percentage progress (`Downloading… 42%`), then switches to a 1-click green **`Install Update`** button to launch the installer cleanly.

### ✨ Recent Highlights (v3.0.7-beta & Core)
- **Hands-Free Auto-Answer in Listening Mode:** 1-click **`Auto-Answer`** toggle in the HUD `Live Listening` bar and **Dashboard → Audio** — detects direct interview/meeting questions from the other speaker, ignores small talk/mic checks, and streams tailored spoken replies automatically.
- **Frameless Resizable HUD:** Drag left/right/bottom edges or bottom-right corner freely without breaking Windows 11 transparency (double-click any edge to reset; width persists across restarts).
- **Word (`.docx`) Resume & Document Import + File Chips:** Zero-dependency `.docx` extraction alongside `.pdf`, `.txt`, and `.md`, displayed as removable file chips separate from manual notes.
- **Unified Conversation Timeline:** Dashboard **Conversation** view & Markdown exports interleave live audio transcripts and AI replies chronologically (with the dedicated **Transcript** tab preserved).
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`) & Fast Streaming:** Electron native `net.fetch` (HTTP/2 + Happy Eyeballs), 1-shot transient retry, Gemini **Fast Mode (Low Thinking)**, KaTeX math rendering, and Local Offline Whisper (`Systran/faster-whisper-base.en` default).

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.8-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.8-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
