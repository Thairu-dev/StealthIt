## 🚀 StealthIt v3.0.10-beta

Welcome to **StealthIt v3.0.10-beta** — an invisible, local-first AI meeting & desktop assistant built with Electron, React, TypeScript, and native Windows stealth APIs.

### 🆕 What's New in v3.0.10-beta
- **Autonomous Voice Mode (Hands-Free Spoken AI Replies):**
  - Speak AI answers aloud directly into your chosen output device or virtual microphone (e.g. VB-Cable) with **5 TTS providers**: **Deepgram Aura-2** (8 natural voices), **OpenAI TTS** (`gpt-4o-mini-tts`), **Google Gemini TTS** (`gemini-2.5-flash-preview-tts`), **Windows Built-In**, and **Local Offline TTS** (`Kokoro-FastAPI` on port `8880` with copyable Docker setup commands in **Dashboard → Audio**).
  - **Progressive MP3 Streaming (`MediaSource`):** Low-latency, scratch-free audio playback routed through a Web Audio `GainNode` (`50%–200%` volume boost) and soft limiter, plus a concise voice preview button and **Allow Interruptions** toggle.
- **Native Turn-Taking, Barge-In & Self-Echo Filtering:**
  - Deepgram WebSocket native VAD & turn-end detection (`endpointing=500`, `utterance_end_ms=1200`), tighter Whisper utterance windows (`7s`), and laptop mic speaker-bleed gating.
  - Smart **Barge-In & Echo Filter** separates real human interruptions and direct questions from self-echo during and after TTS playback.
  - Improved **Question Detection & Pending Queue** inspects recent sentences, handles short follow-ups and comma lead-ins, deduplicates answered bubbles, and uses STAR-ready spoken prompting for concise, natural interview answers.
- **Smooth Single-Bubble Live Transcription:** Continuous live transcript bubbles with faint-until-verified inline interim text and jitter-free stick-to-bottom auto-scroll.
- **Dashboard & Diagnostics Upgrades:**
  - **Live STT Model Fetcher:** Model dropdown + **Fetch Models** button for all 5 STT providers in **Dashboard → Audio**.
  - **Live App Resources Monitor:** Real-time CPU and private memory usage card in **Dashboard → Logs** with periodic `app.log` telemetry.
  - **Permanent Delete Confirmation:** Confirmation modal (`Cancel` / `Delete permanently`, `Esc` support) when deleting individual sessions or clicking **Clear All**.
  - **Dashboard Polish:** Remembers your last active tab across reloads and updates the API Keys tab icon.

### ✨ Recent Highlights (v3.0.9-beta & Core)
- **OpenAI Reasoning & GPT-5/6+ Compatibility:** Automatically omits `temperature` for reasoning/newer models and surfaces clear primary + fallback error details.
- **Direct In-App Update Downloads:** Streams new `.exe` releases directly inside StealthIt with live percentage progress and a 1-click **`Install Update`** button.
- **Frameless Resizable HUD & Word (`.docx`) Import:** Drag edges freely without breaking Windows 11 transparency; import `.docx`, `.pdf`, `.txt`, and `.md` context files as removable chips.
- **True Stealth Mode (`WDA_EXCLUDEFROMCAPTURE`) & Fast Streaming:** Electron native `net.fetch`, Gemini **Fast Mode**, KaTeX math rendering, and Local Offline Whisper.

### 📦 Downloads (Windows 10 / 11 x64)
- **`StealthIt-3.0.10-beta-Setup-x64.exe`** — Standard Windows installer
- **`StealthIt-3.0.10-beta-Portable-x64.exe`** — Standalone portable app (no installation required)

> **Windows SmartScreen Note:** Because Beta builds are currently unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway** to start StealthIt.

### 💬 Beta Feedback
Found a bug, timeout, or have a suggestion?
- Open **Dashboard (`Ctrl+Shift+D`) → Logs** and click **Report Bug** or **Send Logs** (only sanitized diagnostics are shared — never API keys, prompts, transcripts, or screenshots).
- Or open an issue on **[GitHub Issues](https://github.com/Thairu-dev/StealthIt/issues)**.
