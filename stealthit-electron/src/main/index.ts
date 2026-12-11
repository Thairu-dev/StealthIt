import { app, desktopCapturer, ipcMain, session, shell } from 'electron';
import { randomUUID } from 'crypto';
import { createWriteStream } from 'fs';
import { basename, join } from 'path';
import { assemblePromptContext } from '@shared/context';
import { compareSemver } from '@shared/version';
import type {
  AIProviderId,
  AppSettings,
  AskAIRequest,
  PersonaPreset,
  ResourceMetrics,
  SecretKeyName,
  SessionRecord,
  STTProviderId,
  SynthesizeSpeechRequest,
  TranscribeChunkRequest,
  UpdateCheckResult,
} from '@shared/types';
import { captureActiveScreen, grabFrozenFrame, pickCaptureRegion } from './capture';
import { registerGlobalHotkeys, unregisterGlobalHotkeys } from './hotkeys';
import {
  fetchOllamaModels,
  fetchProviderModels,
  streamAIResponse,
  testProviderConnection,
} from './providers';
import { LocalStore } from './storage';
import { appFetch, formatNetworkError, isTransientAIError } from './http';
import { getOsVersionLabel, logger } from './logger';
import { fetchSttModels, transcribeAudioChunk } from './stt';
import { streamSpeechPcm, supportsPcmStreaming, synthesizeSpeech } from './tts';
import { WindowManager } from './windows';

// Enforce single instance so StealthIt never spawns duplicate overlays
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let store: LocalStore;
let windows: WindowManager;
const activeStreams = new Map<string, AbortController>();

function setupSystemAudioLoopbackHandler(): void {
  // Grants Chromium getDisplayMedia() native Windows WASAPI system audio loopback
  // without triggering an OS screen-sharing picker popup.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
      } else {
        callback({});
      }
    } catch {
      callback({});
    }
  });
}

function registerIpcHandlers(): void {
  // Window & Stealth
  ipcMain.handle('stealth:get-status', () => windows.getStealthStatus());
  ipcMain.handle('window:set-hud-height', (_e, height: number) => {
    windows.setHudHeight(height);
  });
  ipcMain.handle('window:set-hud-size', (_e, width: number, height: number) => {
    windows.setHudSize(width, height);
  });
  ipcMain.handle('window:set-ignore-mouse', (_e, ignore: boolean) => {
    windows.setIgnoreMouseEvents(ignore);
  });
  ipcMain.handle('window:toggle-click-through', () => windows.toggleClickThrough());
  ipcMain.handle('window:toggle-visibility', () => windows.toggleVisibility());
  ipcMain.handle('window:open-dashboard', (_e, tab?: string) => {
    windows.openDashboard(tab);
  });
  ipcMain.handle('window:close-dashboard', () => {
    windows.closeDashboard();
  });
  ipcMain.handle('window:minimize-dashboard', () => {
    windows.minimizeDashboard();
  });
  ipcMain.handle('window:toggle-maximize-dashboard', () => windows.toggleMaximizeDashboard());
  ipcMain.handle('window:move-hud', (_e, dx: number, dy: number) => {
    windows.moveHud(dx, dy);
  });
  ipcMain.handle('shell:open-external', async (_e, rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
        await shell.openExternal(parsed.toString());
      }
    } catch {
      // ignore invalid URLs
    }
  });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:check-update', async (): Promise<UpdateCheckResult> => {
    const currentVersion = app.getVersion();
    const fallbackUrl = 'https://github.com/Thairu-dev/StealthIt/releases';
    try {
      const res = await appFetch(
        'https://api.github.com/repos/Thairu-dev/StealthIt/releases/latest',
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `StealthIt/${currentVersion}`,
          },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!res.ok) {
        return {
          currentVersion,
          latestVersion: currentVersion,
          updateAvailable: false,
          releaseUrl: fallbackUrl,
          downloadUrl: fallbackUrl,
          error: `GitHub returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        tag_name?: string;
        name?: string;
        html_url?: string;
        published_at?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const latestRaw = (data.tag_name || '').trim();
      const latestVersion = latestRaw.replace(/^v/i, '') || currentVersion;
      const releaseUrl = data.html_url || fallbackUrl;
      const setupAsset = data.assets?.find((a) => /setup.*\.exe$/i.test(a.name ?? ''));
      const anyExe = data.assets?.find((a) => /\.exe$/i.test(a.name ?? ''));
      const downloadUrl = setupAsset?.browser_download_url || anyExe?.browser_download_url || releaseUrl;
      const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
      return {
        currentVersion,
        latestVersion,
        updateAvailable,
        isPackaged: app.isPackaged,
        releaseUrl,
        downloadUrl,
        releaseName: data.name || latestRaw || undefined,
        publishedAt: data.published_at || undefined,
      };
    } catch (err) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        releaseUrl: fallbackUrl,
        downloadUrl: fallbackUrl,
        error: formatNetworkError(err, 'Could not check for updates.'),
      };
    }
  });
  let lastDownloadedInstallerPath: string | null = null;
  ipcMain.handle(
    'app:download-update',
    async (event, rawUrl: string): Promise<{ ok: boolean; filePath?: string; error?: string }> => {
      try {
        const parsed = new URL(rawUrl);
        if (
          parsed.protocol !== 'https:' ||
          parsed.hostname !== 'github.com' ||
          !parsed.pathname.startsWith('/Thairu-dev/StealthIt/releases/download/')
        ) {
          return { ok: false, error: 'Invalid release download URL.' };
        }
        const fileName = basename(parsed.pathname).replace(/[^a-zA-Z0-9._-]/g, '_');
        if (!fileName.toLowerCase().endsWith('.exe')) {
          return { ok: false, error: 'Release asset is not a Windows installer.' };
        }

        const destPath = join(app.getPath('downloads'), fileName);
        const res = await appFetch(parsed.toString(), {
          headers: { 'User-Agent': `StealthIt/${app.getVersion()}` },
        });
        if (!res.ok || !res.body) {
          return { ok: false, error: `Download failed (HTTP ${res.status}).` };
        }

        const totalBytes = Number(res.headers.get('content-length')) || 0;
        let receivedBytes = 0;
        const reader = res.body.getReader();
        const fileStream = createWriteStream(destPath);
        const sender = event.sender;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              fileStream.write(Buffer.from(value));
              receivedBytes += value.byteLength;
              if (!sender.isDestroyed()) {
                const percent =
                  totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
                sender.send('app:update-download-progress', {
                  percent,
                  receivedBytes,
                  totalBytes,
                });
              }
            }
          }
          await new Promise<void>((resolve, reject) => {
            fileStream.end(() => resolve());
            fileStream.on('error', reject);
          });
        } catch (streamErr) {
          fileStream.destroy();
          throw streamErr;
        }

        lastDownloadedInstallerPath = destPath;
        logger.info('system', 'Downloaded StealthIt update installer', { file: fileName });
        return { ok: true, filePath: destPath };
      } catch (err) {
        return { ok: false, error: formatNetworkError(err, 'Failed to download update.') };
      }
    }
  );
  ipcMain.handle('app:launch-update', async (_e, filePath: string) => {
    if (!lastDownloadedInstallerPath || filePath !== lastDownloadedInstallerPath) return;
    await shell.openPath(lastDownloadedInstallerPath);
  });
  ipcMain.handle('app:quit', () => {
    windows.quit();
  });

  // Screen Capture (always excludes StealthIt's own windows even if Stealth Mode is off)
  ipcMain.handle('capture:screen', async () => {
    const settings = store.getSettings();
    const savedRegion = settings.captureRegion ? settings.captureRegionBounds : null;
    const t0 = Date.now();
    const res = await windows.withSelfExcludedFromCapture(() => captureActiveScreen(savedRegion));
    logger.info('capture', 'Captured screen', {
      width: res.width,
      height: res.height,
      region: Boolean(savedRegion),
      ms: Date.now() - t0,
    });
    return res;
  });

  ipcMain.handle('capture:select-region', async () =>
    pickCaptureRegion(() => windows.withSelfExcludedFromCapture(() => grabFrozenFrame()))
  );

  // Settings & Encrypted Secrets
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:update', (_e, partial: Partial<AppSettings>) => {
    const prev = store.getSettings();
    const updated = store.updateSettings(partial);
    if (partial.stealth) {
      windows.syncStealthSettings(updated.stealth);
    }
    if (partial.shareBetaLogs !== undefined) {
      logger.setAutoSend(Boolean(updated.shareBetaLogs));
    }
    if (partial.activeProvider && partial.activeProvider !== prev.activeProvider) {
      logger.info('system', 'Active AI provider changed', {
        provider: updated.activeProvider,
        model: updated.providers[updated.activeProvider].model,
      });
    }
    if (partial.stt && partial.stt.provider !== prev.stt.provider) {
      logger.info('stt', 'Audio STT provider changed', {
        provider: updated.stt.provider,
        model: updated.stt.model,
      });
    }
    windows.broadcastSettings();
    return updated;
  });

  ipcMain.handle('secrets:status', () => store.getSecretStatus());
  ipcMain.handle('secrets:set', (_e, key: SecretKeyName, value: string) => {
    const status = store.setSecret(key, value);
    // Auto-carry-over OpenAI or Gemini keys to Audio STT when Deepgram isn't configured yet
    if ((key === 'openai' || key === 'gemini') && status[key]) {
      const current = store.getSettings();
      if (current.stt.provider === 'deepgram' && !status.deepgram) {
        store.updateSettings({
          stt: {
            ...current.stt,
            provider: key === 'openai' ? 'openai-whisper' : 'gemini-audio',
            model: key === 'openai' ? 'whisper-1' : 'gemini-2.5-flash',
          },
        });
      }
    }
    windows.broadcastSettings();
    return status;
  });
  ipcMain.handle('secrets:clear', (_e, key: SecretKeyName) => {
    const status = store.clearSecret(key);
    if (key === 'openai' || key === 'anthropic' || key === 'gemini' || key === 'openrouter') {
      const current = store.getSettings();
      store.updateSettings({
        providers: {
          ...current.providers,
          [key]: { ...current.providers[key], cachedModels: [] },
        },
      });
      windows.broadcastSettings();
    }
    return status;
  });
  ipcMain.handle('secrets:deepgram-token', () => store.getSecret('deepgram'));

  // Personas & Sessions
  ipcMain.handle('personas:get', () => store.getPersonas());
  ipcMain.handle('personas:save', (_e, persona: PersonaPreset) => store.savePersona(persona));
  ipcMain.handle('personas:delete', (_e, id: string) => store.deletePersona(id));
  ipcMain.handle('sessions:get', () => store.getSessions());
  ipcMain.handle('sessions:save', (_e, sessionRecord: SessionRecord) => {
    store.saveSession(sessionRecord);
  });
  ipcMain.handle('sessions:delete', (_e, id: string) => store.deleteSession(id));
  ipcMain.handle('sessions:clear-all', () => {
    store.clearAllSessions();
  });

  // AI Streaming (with structured logging + optional automatic fallback on error/timeout)
  ipcMain.handle('ai:ask', (event, req: AskAIRequest) => {
    const requestId = randomUUID();
    const controller = new AbortController();
    activeStreams.set(requestId, controller);

    const settings = store.getSettings();
    const persona = store.getActivePersona();
    const assembled = assemblePromptContext({
      persona,
      settings,
      prompt: req.prompt,
      transcript: req.transcript,
      history: req.history,
      screenshotDataUrl: req.screenshotDataUrl,
    });

    const sender = event.sender;
    const primaryProvider = settings.activeProvider;
    const primaryModel = settings.providers[primaryProvider].model;
    const fb = settings.fallback;
    const canFallback =
      Boolean(fb?.enabled) &&
      Boolean(fb.model?.trim()) &&
      (fb.provider !== primaryProvider || fb.model.trim() !== primaryModel);

    const startedAt = Date.now();
    logger.info('ai', 'AI request started', {
      provider: primaryProvider,
      model: primaryModel,
      hasScreenshot: Boolean(req.screenshotDataUrl),
      history: req.history.length,
      transcriptLines: req.transcript.length,
      fallbackEnabled: canFallback,
    });

    let receivedAnyToken = false;

    const runAttempt = async (
      providerId: AIProviderId,
      modelName: string,
      timeoutMs: number | null
    ): Promise<string> => {
      const attemptController = new AbortController();
      const onOuterAbort = (): void => attemptController.abort();
      controller.signal.addEventListener('abort', onOuterAbort, { once: true });

      let firstTokenAt: number | null = null;
      let timedOut = false;
      const attemptStart = Date.now();
      let watchdog: ReturnType<typeof setTimeout> | null = null;

      if (timeoutMs && timeoutMs > 0) {
        watchdog = setTimeout(() => {
          if (firstTokenAt === null && !controller.signal.aborted) {
            timedOut = true;
            attemptController.abort();
          }
        }, timeoutMs);
      }

      let abnormalFinishReason: string | null = null;
      try {
        let fullText = await streamAIResponse({
          settings,
          store,
          assembled,
          signal: attemptController.signal,
          providerOverride: providerId,
          modelOverride: modelName,
          onFinishReason: (reason) => {
            abnormalFinishReason = reason;
          },
          onChunk: (delta) => {
            if (firstTokenAt === null) {
              firstTokenAt = Date.now();
              receivedAnyToken = true;
              if (watchdog) {
                clearTimeout(watchdog);
                watchdog = null;
              }
            }
            if (!sender.isDestroyed()) {
              sender.send('ai:chunk', { requestId, delta });
            }
          },
        });
        if (abnormalFinishReason) {
          logger.warn('ai', 'AI response stopped early', {
            provider: providerId,
            model: modelName,
            finishReason: abnormalFinishReason,
            chars: fullText.length,
          });
          const note = `\n\n*(Stopped early by ${providerId}: \`${abnormalFinishReason}\` — click Retry)*`;
          fullText += note;
          if (!sender.isDestroyed()) {
            sender.send('ai:chunk', { requestId, delta: note });
          }
        }
        logger.info('ai', 'AI request completed', {
          provider: providerId,
          model: modelName,
          ttftMs: firstTokenAt ? firstTokenAt - attemptStart : Date.now() - attemptStart,
          totalMs: Date.now() - attemptStart,
          chars: fullText.length,
        });
        return fullText;
      } catch (err) {
        if (timedOut) {
          throw new Error(
            `${providerId.toUpperCase()} (${modelName}) timed out waiting ${Math.round((timeoutMs ?? 0) / 1000)}s for first token.`
          );
        }
        throw err;
      } finally {
        if (watchdog) clearTimeout(watchdog);
        controller.signal.removeEventListener('abort', onOuterAbort);
      }
    };

    void (async () => {
      try {
        const timeoutMs = canFallback
          ? Math.max(5, Math.min(180, fb.timeoutSec || 20)) * 1000
          : null;
        let fullText: string;
        try {
          try {
            fullText = await runAttempt(primaryProvider, primaryModel, timeoutMs);
          } catch (firstErr) {
            // 1-shot automatic retry for transient upstream 503/network drops (only if 0 tokens streamed)
            if (!controller.signal.aborted && !receivedAnyToken && isTransientAIError(firstErr)) {
              logger.warn('ai', 'Transient AI error — retrying once', {
                provider: primaryProvider,
                model: primaryModel,
                reason: formatNetworkError(firstErr).slice(0, 160),
              });
              await new Promise((r) => setTimeout(r, 900));
              if (controller.signal.aborted) throw firstErr;
              fullText = await runAttempt(primaryProvider, primaryModel, timeoutMs);
            } else {
              throw firstErr;
            }
          }
        } catch (primaryErr) {
          if (controller.signal.aborted) {
            throw primaryErr;
          }
          const primaryMsg = formatNetworkError(primaryErr, 'Primary provider failed.');
          if (!canFallback) {
            throw primaryErr;
          }
          logger.warn('ai', `Primary failed — switching to fallback`, {
            primary: `${primaryProvider}/${primaryModel}`,
            fallback: `${fb.provider}/${fb.model.trim()}`,
            elapsedMs: Date.now() - startedAt,
            reason: primaryMsg.slice(0, 180),
          });
          try {
            fullText = await runAttempt(fb.provider, fb.model.trim(), null);
          } catch (fallbackErr) {
            if (controller.signal.aborted) throw fallbackErr;
            const fallbackMsg = formatNetworkError(fallbackErr, 'Fallback provider failed.');
            throw new Error(
              `Primary (${primaryProvider}/${primaryModel}) failed: ${primaryMsg} · Fallback (${fb.provider}/${fb.model.trim()}) also failed: ${fallbackMsg}`
            );
          }
        }

        activeStreams.delete(requestId);
        if (!sender.isDestroyed()) {
          sender.send('ai:done', { requestId, fullText });
        }
      } catch (err: unknown) {
        activeStreams.delete(requestId);
        if (controller.signal.aborted) {
          logger.info('ai', 'AI request aborted by user', {
            provider: primaryProvider,
            elapsedMs: Date.now() - startedAt,
          });
          if (!sender.isDestroyed()) {
            sender.send('ai:done', { requestId, fullText: '' });
          }
          return;
        }
        const message = formatNetworkError(err, 'AI request failed.');
        logger.error('ai', 'AI request failed', {
          provider: primaryProvider,
          model: primaryModel,
          elapsedMs: Date.now() - startedAt,
          error: message.slice(0, 220),
        });
        if (!sender.isDestroyed()) {
          sender.send('ai:error', { requestId, error: message });
        }
      }
    })();

    return { requestId };
  });

  ipcMain.handle('ai:abort', (_e, requestId: string) => {
    const controller = activeStreams.get(requestId);
    if (controller) {
      controller.abort();
      activeStreams.delete(requestId);
    }
  });

  ipcMain.handle('ai:test-provider', async (_e, provider: AIProviderId) =>
    testProviderConnection(store, provider)
  );
  ipcMain.handle('ai:fetch-models', async (_e, provider: AIProviderId) => {
    const result = await fetchProviderModels(store, provider);
    if (result.ok && result.models.length > 0) {
      const current = store.getSettings();
      store.updateSettings({
        providers: {
          ...current.providers,
          [provider]: {
            ...current.providers[provider],
            cachedModels: result.models,
          },
        },
      });
      windows.broadcastSettings();
    }
    return result;
  });
  ipcMain.handle('ai:ollama-models', async (_e, baseUrl: string) => fetchOllamaModels(baseUrl));
  ipcMain.handle('stt:fetch-models', async (_e, provider: STTProviderId) =>
    fetchSttModels(store, provider)
  );

  // STT Chunk Transcription
  ipcMain.handle('stt:transcribe', async (_e, req: TranscribeChunkRequest) => {
    const t0 = Date.now();
    const result = await transcribeAudioChunk(store, req);
    const ms = Date.now() - t0;
    const provider = store.getSettings().stt.provider;
    const slowThresholdMs = provider === 'local-whisper' ? 10000 : 3000;
    if (result.error) {
      logger.error('stt', 'STT transcription error', {
        provider,
        speaker: req.speaker,
        ms,
        error: result.error.slice(0, 180),
      });
    } else if (ms > slowThresholdMs) {
      logger.warn('stt', 'Slow STT transcription', {
        provider,
        speaker: req.speaker,
        ms,
        chars: result.text.length,
      });
    } else if (result.text.length > 0) {
      logger.info('stt', 'STT transcribed', {
        provider,
        speaker: req.speaker,
        ms,
        chars: result.text.length,
      });
    }
    return result;
  });

  // TTS Speech Synthesis (Autonomous Voice Mode & manual Speak)
  ipcMain.handle('tts:synthesize', async (_e, req: SynthesizeSpeechRequest) => {
    const t0 = Date.now();
    const result = await synthesizeSpeech(store, req);
    const ms = Date.now() - t0;
    const provider = req.providerOverride ?? store.getSettings().tts.provider;
    if (result.error) {
      logger.error('stt', 'TTS synthesis error', {
        provider,
        ms,
        error: result.error.slice(0, 180),
      });
    } else {
      logger.info('stt', 'TTS synthesized', {
        provider,
        ms,
        chars: req.text.length,
      });
    }
    return result;
  });

  // Progressive PCM TTS streaming (starts playback at time-to-first-byte)
  const activeTtsStreams = new Map<string, AbortController>();
  ipcMain.handle('tts:supports-stream', (_e, provider: string) => supportsPcmStreaming(provider));
  ipcMain.handle(
    'tts:stream-start',
    (event, payload: { streamId: string; req: SynthesizeSpeechRequest }) => {
      const { streamId, req } = payload;
      const controller = new AbortController();
      activeTtsStreams.set(streamId, controller);
      const sender = event.sender;
      const provider = req.providerOverride ?? store.getSettings().tts.provider;
      const t0 = Date.now();
      let bytes = 0;
      void streamSpeechPcm(
        store,
        req,
        (chunk) => {
          bytes += chunk.byteLength;
          if (!sender.isDestroyed()) {
            sender.send('tts:stream-chunk', { streamId, chunk });
          }
        },
        controller.signal
      ).then((result) => {
        activeTtsStreams.delete(streamId);
        if (result.error) {
          logger.error('stt', 'TTS stream error', {
            provider,
            ms: Date.now() - t0,
            error: result.error.slice(0, 180),
          });
        } else if (!controller.signal.aborted) {
          logger.info('stt', 'TTS streamed', {
            provider,
            ttfbMs: result.ttfbMs,
            totalMs: Date.now() - t0,
            chars: req.text.length,
            kb: Math.round(bytes / 1024),
          });
        }
        if (!sender.isDestroyed()) {
          sender.send('tts:stream-end', { streamId, error: result.error });
        }
      });
      return { ok: true };
    }
  );
  ipcMain.handle('tts:stream-cancel', (_e, streamId: string) => {
    activeTtsStreams.get(streamId)?.abort();
    activeTtsStreams.delete(streamId);
  });

  // Logs
  const initSettings = store.getSettings();
  logger.setAutoSend(Boolean(initSettings.shareBetaLogs));
  logger.info('system', 'StealthIt started', {
    version: app.getVersion(),
    os: getOsVersionLabel(),
    arch: process.arch,
    provider: initSettings.activeProvider,
    sttProvider: initSettings.stt.provider,
  });
  ipcMain.handle('logs:get', () => logger.getEntries());
  ipcMain.handle('system:metrics', () => collectResourceMetrics());
  ipcMain.handle('logs:clear', () => {
    logger.clear();
  });
  ipcMain.handle('logs:open-folder', async () => {
    const dir = logger.getLogDir();
    if (dir) {
      await shell.openPath(dir);
    }
  });
  ipcMain.handle('logs:send-report', async (_e, note?: string) =>
    logger.sendDiagnosticReport(note)
  );
}

const appStartedAt = Date.now();
let resourceMonitorTimer: ReturnType<typeof setInterval> | null = null;
let resourceInitTimer: ReturnType<typeof setTimeout> | null = null;

function collectResourceMetrics(): ResourceMetrics {
  const raw = app.getAppMetrics();
  const labelFor = (type: string): string => {
    if (type === 'Browser') return 'Main';
    if (type === 'Tab') return 'Renderer';
    if (type === 'Utility') return 'Utility';
    return type;
  };
  const processes = raw
    .map((m) => ({
      type: labelFor(m.type),
      pid: m.pid,
      cpuPercent: Math.round((m.cpu?.percentCPUUsage ?? 0) * 10) / 10,
      // Use privateBytes (matches Windows Task Manager) instead of workingSetSize
      // which double-counts shared Chromium DLLs across every subprocess.
      ramMb: Math.round((((m.memory?.privateBytes ?? m.memory?.workingSetSize ?? 0)) / 1024) * 10) / 10,
    }))
    .sort((a, b) => b.ramMb - a.ramMb);

  const totalRamMb = Math.round(processes.reduce((s, p) => s + p.ramMb, 0) * 10) / 10;
  const totalCpuPercent = Math.round(processes.reduce((s, p) => s + p.cpuPercent, 0) * 10) / 10;
  return {
    totalRamMb,
    totalCpuPercent,
    processCount: processes.length,
    uptimeSec: Math.round((Date.now() - appStartedAt) / 1000),
    processes,
  };
}

function startResourceTelemetry(): void {
  let minuteTick = 0;
  const logSnapshot = (warnOnly: boolean): void => {
    const m = collectResourceMetrics();
    const highRam = m.totalRamMb >= 500;
    const highCpu = m.totalCpuPercent >= 35;
    if (highRam || highCpu) {
      const top = m.processes[0];
      logger.warn('system', 'High resource usage', {
        ramMb: Math.round(m.totalRamMb),
        cpuPercent: m.totalCpuPercent,
        procs: m.processCount,
        topProc: top ? `${top.type}:${Math.round(top.ramMb)}MB/${top.cpuPercent}%` : 'none',
      });
    } else if (!warnOnly) {
      logger.info('system', 'Resource snapshot', {
        ramMb: Math.round(m.totalRamMb),
        cpuPercent: m.totalCpuPercent,
        procs: m.processCount,
        uptimeMin: Math.round(m.uptimeSec / 60),
      });
    }
  };

  // Baseline snapshot 15s after startup once HUD/Dashboard settle
  resourceInitTimer = setTimeout(() => {
    resourceInitTimer = null;
    logSnapshot(false);
  }, 15000);

  // Check for spikes every 60s; log a normal snapshot every 5 minutes
  resourceMonitorTimer = setInterval(() => {
    minuteTick++;
    logSnapshot(minuteTick % 5 !== 0);
  }, 60000);
}

app.on('second-instance', () => {
  windows?.showHud(true);
});

void app.whenReady().then(() => {
  store = new LocalStore();
  windows = new WindowManager(store);

  setupSystemAudioLoopbackHandler();
  registerIpcHandlers();
  windows.createWindows();
  registerGlobalHotkeys(windows);
  startResourceTelemetry();
});

app.on('will-quit', () => {
  if (resourceInitTimer) {
    clearTimeout(resourceInitTimer);
    resourceInitTimer = null;
  }
  if (resourceMonitorTimer) {
    clearInterval(resourceMonitorTimer);
    resourceMonitorTimer = null;
  }
  unregisterGlobalHotkeys();
  for (const ctrl of activeStreams.values()) {
    ctrl.abort();
  }
  activeStreams.clear();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
