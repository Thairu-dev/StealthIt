## 🚀 StealthIt v3.0.7-beta

Welcome to **StealthIt v3.0.7-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.7-beta
- **Hands-Free Auto-Answer in Listening Mode:** New 1-click **`Auto-Answer`** toggle in the HUD `Live Listening` bar (and **Dashboard → Audio**). Automatically detects direct interview/meeting questions from the other speaker, ignores small talk/mic checks, and streams tailored spoken replies with zero clicks (1.6s debounce + 12s cooldown).
- **Frameless Resizable HUD:** Drag the **left edge**, **right edge**, **bottom edge**, or **bottom-right corner** to resize the HUD freely while keeping Windows 11 transparency intact (double-click any edge to reset; width persists across restarts; auto-grows cleanly by default).
- **Word (`.docx`) Resume & Document Import + Uploaded File Chips:** Full zero-dependency `.docx` text extraction alongside `.pdf`, `.txt`, and `.md` in both **Personas & Context** and the HUD. Uploaded resumes now appear as removable file chips separate from your manual notes, and both are sent silently to the AI when `Context On` is active.
- **Unified Conversation Timeline in Dashboard History:** The **Conversation** tab and Markdown exports now interleave live audio transcripts and AI replies chronologically so you can review the full meeting flow (with the dedicated **Transcript** tab preserved alongside it).
- **Cleaner HUD Toolbar & Gemini Early-Stop Detection:** Compact **`Assist`** button, always-visible model selector at any HUD width, explicit `finishReason` warning logs & inline notice if Gemini stops early (`RECITATION` / `SAFETY` / `MAX_TOKENS`), and source-aware update banner (`Copy git pull && npm install` when running from source).

### ✨ Core Highlights
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`):** Hidden from taskbar and screen sharing (Zoom, Teams, Google Meet, Discord, OBS), plus **Ghost Click-Through Mode** (`Ctrl+Shift+T`) and **KaTeX Math Rendering**.
- **Fast Vision & Resilient Streaming:** Electron native `net.fetch` (HTTP/2 + Happy Eyeballs), 1-shot transient retry, Gemini **Fast Mode (Low Thinking)**, and optimized full-screen capture compression (`1440px` JPEG `80`, Saved Regions up to `1920px`).
- **Dual-Channel Live Audio:** Deepgram Live, Groq Whisper (free tier), OpenAI Whisper, Google Gemini Audio, and Local Offline Whisper (`Systran/faster-whisper-base.en` default with CPU/GPU model selector & 1-click copy setup commands).
- **In-App Update Notifier & Activity Logs:** Automatic GitHub Releases check + opt-in Beta diagnostics & 1-click GitHub Bug Reports.

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.7-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.7-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
