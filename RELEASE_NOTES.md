## 🚀 StealthIt v3.0.4-beta

Welcome to **StealthIt v3.0.4-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.4-beta
- **Faster Vision & Gemini Streaming:** Added **Fast Mode (Low Thinking)** for Google Gemini (enabled by default, toggleable in **Dashboard → AI Providers → Google Gemini**) and optimized full-screen capture compression (`1440px` JPEG `80`, keeping cropped Saved Regions up to `1920px` JPEG `85`) for noticeably faster first-token speed.
- **Unified Chat & Live Transcript Flow:** Live audio transcripts and AI responses now flow together chronologically inside one scrollable chat feed with clean chat bubbles, 30-second turn-merging, and automatic chunk-seam deduplication (no more pinned transcript drawer or noisy `Them`/`Me` labels).
- **In-HUD History & Resume:** Added a **History** button right inside the HUD sub-header to search past chats and click any session to immediately resume and continue chatting.
- **Strict Screen-Height Clamping & Cleaner Header:** Long AI responses now stay strictly within screen bounds so the HUD input bar never clips off-screen; removed the duplicate `Analyze screen` pill from the sub-header so all controls fit cleanly.
- **Local Offline Whisper Improvements:** Set **`Systran/faster-whisper-base.en`** as the new default (fast & highly accurate on CPU), added a model selector dropdown with CPU vs. NVIDIA GPU guidance, added 1-click **Copy** buttons on all Docker/Python setup commands, updated default Gemini Audio model to `gemini-flash-latest`, and tuned local CPU warning thresholds & echo/hallucination filtering.

### ✨ Core Highlights
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`):** Hidden from the taskbar and screen sharing (Zoom, Teams, Google Meet, Discord, OBS), plus **Ghost Click-Through Mode** (`Ctrl+Shift+T`).
- **Full Math & LaTeX Rendering:** KaTeX support (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`) in the HUD and Chat History.
- **In-Memory Vision & Saved Region Capture:** Instant full-screen capture (`Ctrl+Enter`) or one-time saved screen region cropping, always excluding StealthIt's own windows.
- **Dual-Channel Live Audio:** Supports **Deepgram Live**, **Groq Whisper** (free tier), **OpenAI Whisper**, **Google Gemini Audio**, and **Local Offline Whisper** — plus hands-free **"What should I say?"** (`Ctrl+Shift+Enter`).
- **Multi-Provider AI + Automatic Fallback:** OpenAI, Anthropic Claude, Google Gemini, OpenRouter/Custom keyless endpoints, and Ollama — with automatic failover on errors or first-token timeouts.

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.4-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.4-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
