## 🚀 StealthIt v3.0.9-beta

Welcome to **StealthIt v3.0.9-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.9-beta
- **OpenAI Reasoning & GPT-5/6+ Compatibility:** Automatically omits `temperature` for OpenAI reasoning and newer models (`o1`, `o3`, `o4`, `gpt-5*`, `gpt-6*`) and auto-retries without `temperature` if any OpenAI-compatible model rejects custom temperature values.
- **Cleaner Provider & Fallback Error Reporting:** Parses human-readable error messages out of raw API JSON responses and clearly reports **both** primary and fallback failures when a fallback attempt also fails (instead of masking the primary error).

### ✨ Recent Highlights (v3.0.8-beta & Core)
- **Direct In-App Update Downloads:** Streams new `.exe` releases directly inside StealthIt with live percentage progress and a 1-click **`Install Update`** button (no blank browser tab).
- **Hands-Free Auto-Answer in Listening Mode:** 1-click **`Auto-Answer`** toggle in the HUD `Live Listening` bar and **Dashboard → Audio** — detects direct interview/meeting questions from the other speaker, ignores small talk/mic checks, and streams tailored spoken replies automatically.
- **Frameless Resizable HUD:** Drag left/right/bottom edges or bottom-right corner freely without breaking Windows 11 transparency (double-click any edge to reset; width persists across restarts).
- **Word (`.docx`) Resume & Document Import + File Chips:** Zero-dependency `.docx` extraction alongside `.pdf`, `.txt`, and `.md`, displayed as removable file chips separate from manual notes.
- **Unified Conversation Timeline:** Dashboard **Conversation** view & Markdown exports interleave live audio transcripts and AI replies chronologically (with the dedicated **Transcript** tab preserved).
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`) & Fast Streaming:** Electron native `net.fetch` (HTTP/2 + Happy Eyeballs), 1-shot transient retry, Gemini **Fast Mode (Low Thinking)**, KaTeX math rendering, and Local Offline Whisper (`Systran/faster-whisper-base.en` default).

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.9-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.9-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
