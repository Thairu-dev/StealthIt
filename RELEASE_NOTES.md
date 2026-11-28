## 🚀 StealthIt v3.0.3-beta

Welcome to **StealthIt v3.0.3-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.3-beta
- **Full Math & LaTeX Rendering:** Added KaTeX support (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`) in the HUD chat and Chat History so mathematical signs (`≥`, `≤`, `≠`, `±`, fractions, roots, Greek letters, and equations) render cleanly.
- **Stay on Latest Message When Re-Expanding:** Expanding the HUD from collapsed now jumps directly to the latest message instead of starting back at the first message.
- **Windows OS Version Logging:** Logs Windows version/build (`Windows 10` / `Windows 11`) on startup and in Beta diagnostic reports for faster troubleshooting.
- **Unfocused HUD White-Frame Fix:** Upgraded to **Electron 38.8.6** (includes upstream Windows 11 frameless blur fix) and set `WS_EX_TOOLWINDOW` (`type: 'toolbar'`) so the floating HUD stays clean and hidden from Alt+Tab.
- **Zero Focus-Steal on Capture & Toggle:** `Ctrl+Enter` and `Ctrl+\` now reveal the HUD via `showInactive()`, keeping focus and open dropdown menus intact in browsers, IDEs, and meeting apps.
- **App Version Badge & Auto-Synced Releases:** Live version badge (`v3.0.3-beta`) in the Dashboard titlebar and automatic version syncing with release tags.
- **Improved Activity Logs:** Persists recent logs across restarts, logs every STT transcription latency (`ms`) and provider switch locally, and supports opt-in Beta diagnostics & 1-click GitHub Bug Reports.
- **Provider & Audio Polish:** Labeled **`OpenRouter / Custom`** clearly for DeepSeek, Qwen, GLM, Kimi, and self-hosted servers; updated default Gemini model to `gemini-flash-latest`; added actionable Local Offline Whisper setup steps & error messages.

### ✨ Core Highlights
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`):** Hidden from the taskbar and screen sharing (Zoom, Teams, Google Meet, Discord, OBS), plus **Ghost Click-Through Mode** (`Ctrl+Shift+T`).
- **In-Memory Vision & Saved Region Capture:** Instant full-screen capture (`Ctrl+Enter`) or one-time saved screen region cropping, always excluding StealthIt's own windows.
- **Dual-Channel Live Audio (`THEM` + `ME`):** Supports **Deepgram Live**, **Groq Whisper** (free tier), **OpenAI Whisper**, **Google Gemini Audio** (shared key carry-over), and **Local Offline Whisper** — plus hands-free **"What should I say?"** (`Ctrl+Shift+Enter`).
- **Multi-Provider AI + Automatic Fallback:** OpenAI, Anthropic Claude, Google Gemini, OpenRouter/Custom keyless endpoints, and Ollama — with automatic failover on errors or first-token timeouts.

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.3-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.3-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
