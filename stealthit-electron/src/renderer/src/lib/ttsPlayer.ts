import { prepareTextForSpeech } from '@shared/ttsText';
import type { SynthesizeSpeechResult, TTSConfig, TTSProviderId } from '@shared/types';
import { getBridge } from './bridge';

export interface TtsSpeakCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (msg: string) => void;
}

type AudioContextWithSinkId = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

interface OutputChain {
  gain: GainNode;
  limiter: DynamicsCompressorNode;
  analyser: AnalyserNode;
}

interface StreamSession {
  runId: number;
  ttsConfig: TTSConfig;
  callbacks: TtsSpeakCallbacks;
  queue: Array<{ text: string; synthPromise?: Promise<SynthesizeSpeechResult> }>;
  ended: boolean;
  draining: boolean;
  notifyWaiter: (() => void) | null;
  chain: OutputChain | null;
}

interface PcmStreamHandlers {
  onChunk: (chunk: Uint8Array) => void;
  onEnd: (error?: string) => void;
}

/**
 * Progressive MP3 streaming providers via native Chromium MediaSource (`audio/mpeg`):
 * - 15x smaller than raw PCM (~40 KB vs ~600 KB) -> zero network underruns
 * - Decoded continuously by Chromium's native MP3 decoder -> zero chunk-seam scratches
 * - Starts playing as soon as the first MP3 frames arrive (~0.4-0.8s TTFB)
 */
const MP3_STREAMING_PROVIDERS = new Set<TTSProviderId>(['deepgram-tts', 'openai-tts']);

function supportsMp3MediaSource(): boolean {
  return typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg');
}

/**
 * Splits a multi-sentence reply so the first sentence starts playing quickly
 * while the remainder follows back-to-back (zero gap between chunks).
 */
function splitIntoSpeechChunks(text: string): string[] {
  if (text.length <= 150) return [text];
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return [text];

  let firstChunk = sentences[0];
  let idx = 1;
  while (idx < sentences.length && firstChunk.length < 38) {
    firstChunk = `${firstChunk} ${sentences[idx]}`;
    idx++;
  }
  if (idx >= sentences.length) return [firstChunk];

  const chunks: string[] = [firstChunk];
  let current = '';
  for (let i = idx; i < sentences.length; i++) {
    const next = current ? `${current} ${sentences[i]}` : sentences[i];
    if (current && next.length > 260) {
      chunks.push(current);
      current = sentences[i];
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

class TtsPlayer {
  private audioCtx: AudioContextWithSinkId | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private currentMediaEl: HTMLAudioElement | null = null;
  private currentMediaSourceNode: MediaElementAudioSourceNode | null = null;
  private currentMediaUrl: string | null = null;
  private activeRunId = 0;
  private speaking = false;
  private onMuteChange: ((muted: boolean) => void) | null = null;
  private unmuteTimer: number | null = null;
  private activeStream: StreamSession | null = null;
  private activePcmStreamId: string | null = null;
  private pcmHandlers = new Map<string, PcmStreamHandlers>();
  private pcmListenersAttached = false;
  private recentSpokenText = '';
  private echoWindowUntil = 0;
  private analyserBuf = new Float32Array(256);

  public registerMuteHook(hook: (muted: boolean) => void): void {
    this.onMuteChange = hook;
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public getRecentSpokenText(): string {
    return this.recentSpokenText;
  }

  public isInEchoWindow(): boolean {
    return this.speaking || Date.now() < this.echoWindowUntil;
  }

  /** Real-time RMS energy of StealthIt's own TTS output (0 when silent). */
  public getOutputRms(): number {
    const analyser = this.activeStream?.chain?.analyser;
    if (!this.speaking || !analyser) return 0;
    analyser.getFloatTimeDomainData(this.analyserBuf);
    let sum = 0;
    for (let i = 0; i < this.analyserBuf.length; i++) {
      sum += this.analyserBuf[i] * this.analyserBuf[i];
    }
    return Math.sqrt(sum / this.analyserBuf.length);
  }

  private attachPcmListeners(): void {
    if (this.pcmListenersAttached) return;
    this.pcmListenersAttached = true;
    const bridge = getBridge();
    bridge.onTtsStreamChunk(({ streamId, chunk }) => {
      this.pcmHandlers.get(streamId)?.onChunk(chunk);
    });
    bridge.onTtsStreamEnd(({ streamId, error }) => {
      const handler = this.pcmHandlers.get(streamId);
      if (handler) {
        this.pcmHandlers.delete(streamId);
        handler.onEnd(error);
      }
    });
  }

  private setLoopbackMute(muted: boolean): void {
    if (this.unmuteTimer !== null) {
      window.clearTimeout(this.unmuteTimer);
      this.unmuteTimer = null;
    }
    if (muted) {
      this.onMuteChange?.(true);
    } else {
      // 600ms tail guard so residual speaker/WASAPI echo dies out before STT resumes
      this.unmuteTimer = window.setTimeout(() => {
        this.unmuteTimer = null;
        if (!this.speaking) {
          this.onMuteChange?.(false);
        }
      }, 600);
    }
  }

  public stop(): void {
    const wasSpeaking = this.speaking;
    this.activeRunId++;
    this.speaking = false;
    if (wasSpeaking) {
      // Keep echo text window for 3.5s so late-arriving Deepgram finals of our own last words get filtered
      this.echoWindowUntil = Date.now() + 3500;
    }
    if (this.activeStream) {
      this.activeStream.ended = true;
      this.activeStream.notifyWaiter?.();
      this.disconnectChain(this.activeStream);
      this.activeStream = null;
    }

    if (this.activePcmStreamId) {
      void getBridge().cancelTtsStream(this.activePcmStreamId);
      this.activePcmStreamId = null;
    }
    // Resolve any pending stream promises so drain loops exit immediately
    const pending = Array.from(this.pcmHandlers.values());
    this.pcmHandlers.clear();
    pending.forEach((h) => h.onEnd());

    if (this.currentMediaEl) {
      try {
        this.currentMediaEl.onended = null;
        this.currentMediaEl.onerror = null;
        this.currentMediaEl.pause();
        this.currentMediaEl.src = '';
      } catch {
        // ignore
      }
      this.currentMediaEl = null;
    }
    if (this.currentMediaSourceNode) {
      try {
        this.currentMediaSourceNode.disconnect();
      } catch {
        // ignore
      }
      this.currentMediaSourceNode = null;
    }
    if (this.currentMediaUrl) {
      URL.revokeObjectURL(this.currentMediaUrl);
      this.currentMediaUrl = null;
    }

    if (this.currentSource) {
      try {
        this.currentSource.onended = null;
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // ignore
      }
      this.currentSource = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.setLoopbackMute(false);
  }

  private async ensureAudioContext(outputDeviceId: string): Promise<AudioContextWithSinkId> {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContext() as AudioContextWithSinkId;
    }
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }
    if (typeof this.audioCtx.setSinkId === 'function') {
      const targetSink = outputDeviceId && outputDeviceId !== 'default' ? outputDeviceId : '';
      try {
        await this.audioCtx.setSinkId(targetSink);
      } catch {
        // Fall back to default output device if saved sink is unplugged
      }
    }
    return this.audioCtx;
  }

  /** Gain boost + transparent soft limiter + RMS analyser for acoustic barge-in. */
  private createChain(ctx: AudioContext, ttsConfig: TTSConfig): OutputChain {
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.5, Math.min(2.0, ttsConfig.volume ?? 1.35));
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.0005;
    limiter.release.value = 0.12;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    gain.connect(limiter);
    limiter.connect(analyser);
    analyser.connect(ctx.destination);
    return { gain, limiter, analyser };
  }

  private disconnectChain(session: StreamSession): void {
    if (!session.chain) return;
    try {
      session.chain.gain.disconnect();
      session.chain.limiter.disconnect();
      session.chain.analyser.disconnect();
    } catch {
      // ignore
    }
    session.chain = null;
  }

  private getPlaybackRate(ttsConfig: TTSConfig): number {
    // OpenAI applies speed server-side; Gemini/Deepgram use client playbackRate
    if (
      (ttsConfig.provider === 'gemini-tts' || ttsConfig.provider === 'deepgram-tts') &&
      ttsConfig.speed &&
      ttsConfig.speed !== 1
    ) {
      return Math.max(0.75, Math.min(1.5, ttsConfig.speed));
    }
    return 1;
  }

  /**
   * Streams compact MP3 frames progressively into a native Chromium MediaSource
   * routed through GainNode + Limiter + AnalyserNode. Starts playing on the very
   * first MP3 chunk (~0.4-0.8s TTFB) with zero chunk seams or scratches.
   */
  private async playMp3Stream(text: string, session: StreamSession): Promise<string | undefined> {
    this.attachPcmListeners();
    const ctx = await this.ensureAudioContext(session.ttsConfig.outputDeviceId);
    if (session.runId !== this.activeRunId) return undefined;
    if (!session.chain) session.chain = this.createChain(ctx, session.ttsConfig);
    const chain = session.chain;
    const rate = this.getPlaybackRate(session.ttsConfig);
    const streamId = `tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return new Promise<string | undefined>((resolve) => {
      const ms = new MediaSource();
      const url = URL.createObjectURL(ms);
      const audio = new Audio(url);
      audio.playbackRate = rate;
      const mediaNode = ctx.createMediaElementSource(audio);
      mediaNode.connect(chain.gain);

      this.currentMediaUrl = url;
      this.currentMediaEl = audio;
      this.currentMediaSourceNode = mediaNode;

      const chunkQueue: Uint8Array[] = [];
      let sourceBuffer: SourceBuffer | null = null;
      let streamEnded = false;
      let streamError: string | undefined;
      let startedPlay = false;
      let settled = false;

      const finishStream = (err?: string): void => {
        if (settled) return;
        settled = true;
        if (this.activePcmStreamId === streamId) this.activePcmStreamId = null;
        this.pcmHandlers.delete(streamId);
        if (this.currentMediaEl === audio) {
          try {
            audio.onended = null;
            audio.onerror = null;
            audio.pause();
            audio.src = '';
          } catch {
            // ignore
          }
          this.currentMediaEl = null;
        }
        if (this.currentMediaSourceNode === mediaNode) {
          try {
            mediaNode.disconnect();
          } catch {
            // ignore
          }
          this.currentMediaSourceNode = null;
        }
        if (this.currentMediaUrl === url) {
          URL.revokeObjectURL(url);
          this.currentMediaUrl = null;
        }
        resolve(err);
      };

      const pumpBuffer = (): void => {
        if (settled || session.runId !== this.activeRunId) return;
        if (!sourceBuffer || sourceBuffer.updating) return;
        if (chunkQueue.length > 0) {
          const next = chunkQueue.shift()!;
          try {
            sourceBuffer.appendBuffer(new Uint8Array(next));
          } catch {
            // ignore transient quota/state errors on abort
          }
          if (!startedPlay) {
            startedPlay = true;
            void audio.play().catch(() => {});
          }
          return;
        }
        if (streamEnded && ms.readyState === 'open') {
          try {
            ms.endOfStream();
          } catch {
            // ignore
          }
          if (!startedPlay) {
            finishStream(streamError);
          }
        }
      };

      ms.addEventListener('sourceopen', () => {
        if (settled || session.runId !== this.activeRunId) return;
        try {
          sourceBuffer = ms.addSourceBuffer('audio/mpeg');
          sourceBuffer.addEventListener('updateend', pumpBuffer);
          pumpBuffer();
        } catch (err) {
          finishStream(err instanceof Error ? err.message : 'Could not initialize MP3 stream.');
        }
      });

      audio.onended = () => finishStream(streamError);
      audio.onerror = () => finishStream(streamError || 'MP3 stream playback failed.');

      const handlers: PcmStreamHandlers = {
        onChunk: (incoming) => {
          if (settled || session.runId !== this.activeRunId) return;
          const bytes = incoming instanceof Uint8Array ? incoming : new Uint8Array(incoming);
          if (bytes.byteLength === 0) return;
          chunkQueue.push(bytes);
          pumpBuffer();
        },
        onEnd: (error) => {
          streamEnded = true;
          if (error) streamError = error;
          if (session.runId !== this.activeRunId) {
            finishStream();
            return;
          }
          pumpBuffer();
        },
      };

      this.pcmHandlers.set(streamId, handlers);
      this.activePcmStreamId = streamId;
      getBridge()
        .startTtsStream(streamId, {
          text,
          providerOverride: session.ttsConfig.provider,
          voiceOverride: session.ttsConfig.voice,
          speedOverride: session.ttsConfig.speed,
        })
        .catch((err: unknown) => {
          const h = this.pcmHandlers.get(streamId);
          if (h) {
            this.pcmHandlers.delete(streamId);
            h.onEnd(err instanceof Error ? err.message : 'Failed to start TTS stream.');
          }
        });
    });
  }

  private async playAudioBuffer(
    audioBase64: string,
    session: StreamSession
  ): Promise<void> {
    const bin = atob(audioBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }

    const ctx = await this.ensureAudioContext(session.ttsConfig.outputDeviceId);
    if (session.runId !== this.activeRunId) return;

    const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
    if (session.runId !== this.activeRunId) return;
    if (!session.chain) session.chain = this.createChain(ctx, session.ttsConfig);
    const chain = session.chain;

    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.playbackRate.value = this.getPlaybackRate(session.ttsConfig);
      source.connect(chain.gain);

      this.currentSource = source;
      source.onended = () => {
        if (this.currentSource === source) {
          this.currentSource = null;
        }
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        resolve();
      };
      source.start(0);
    });
  }

  private playBrowserUtterance(
    cleanText: string,
    ttsConfig: TTSConfig,
    runId: number
  ): Promise<string | undefined> {
    return new Promise((resolve) => {
      if (runId !== this.activeRunId) {
        resolve(undefined);
        return;
      }
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve('Windows speech synthesis is unavailable in this environment.');
        return;
      }
      try {
        const utterance = new SpeechSynthesisUtterance(cleanText);
        utterance.rate = Math.max(0.7, Math.min(1.6, ttsConfig.speed || 1.0));
        utterance.volume = Math.max(0.2, Math.min(1.0, ttsConfig.volume ?? 1.0));
        const voices = window.speechSynthesis.getVoices();
        if (ttsConfig.voice && ttsConfig.voice !== 'default') {
          const matched = voices.find((v) => v.name === ttsConfig.voice);
          if (matched) utterance.voice = matched;
        }
        utterance.onend = () => resolve(undefined);
        utterance.onerror = (ev) =>
          resolve(
            ev.error === 'interrupted' || ev.error === 'canceled'
              ? undefined
              : `Speech error: ${ev.error}`
          );
        window.speechSynthesis.speak(utterance);
      } catch (err) {
        resolve(err instanceof Error ? err.message : 'Browser speech playback failed.');
      }
    });
  }

  /**
   * Starts a live streaming TTS session so Sentence 1 begins synthesizing
   * while the LLM is still streaming the rest of the answer.
   */
  public startStream(ttsConfig: TTSConfig, callbacks: TtsSpeakCallbacks = {}): number {
    this.stop();
    const runId = ++this.activeRunId;
    this.speaking = true;
    this.recentSpokenText = '';
    this.echoWindowUntil = 0;
    // Only hard-mute STT capture when Barge-In is disabled (strict mute mode).
    // When Barge-In is enabled (default), STT stays live so interruptions are caught
    // immediately while ttsEchoFilter drops StealthIt's own voice.
    if (ttsConfig.bargeIn === false) {
      this.setLoopbackMute(true);
    }
    callbacks.onStart?.();

    const session: StreamSession = {
      runId,
      ttsConfig,
      callbacks,
      queue: [],
      ended: false,
      draining: false,
      notifyWaiter: null,
      chain: null,
    };
    this.activeStream = session;
    void this.drainStream(session);
    return runId;
  }

  public pushStreamSentence(runId: number, rawSentence: string): void {
    const session = this.activeStream;
    if (!session || session.runId !== runId || session.ended) return;
    const cleanText = prepareTextForSpeech(rawSentence);
    if (!cleanText) return;
    this.recentSpokenText = this.recentSpokenText
      ? `${this.recentSpokenText} ${cleanText}`
      : cleanText;
    session.queue.push({ text: cleanText });
    session.notifyWaiter?.();
    session.notifyWaiter = null;
  }

  public endStream(runId: number): void {
    const session = this.activeStream;
    if (!session || session.runId !== runId) return;
    session.ended = true;
    session.notifyWaiter?.();
    session.notifyWaiter = null;
  }

  private async drainStream(session: StreamSession): Promise<void> {
    if (session.draining) return;
    session.draining = true;
    const useStreaming =
      MP3_STREAMING_PROVIDERS.has(session.ttsConfig.provider) && supportsMp3MediaSource();

    const synthesize = (text: string): Promise<SynthesizeSpeechResult> =>
      getBridge().synthesizeSpeech({
        text,
        providerOverride: session.ttsConfig.provider,
        voiceOverride: session.ttsConfig.voice,
        speedOverride: session.ttsConfig.speed,
      });

    const finish = (errorMsg?: string): void => {
      if (session.runId !== this.activeRunId) return;
      this.speaking = false;
      this.echoWindowUntil = Date.now() + 3500;
      this.currentSource = null;
      this.disconnectChain(session);
      if (this.activeStream === session) {
        this.activeStream = null;
      }
      this.setLoopbackMute(false);
      if (errorMsg) {
        session.callbacks.onError?.(errorMsg);
      }
      session.callbacks.onEnd?.();
    };

    try {
      while (session.runId === this.activeRunId) {
        if (session.queue.length === 0) {
          if (session.ended) break;
          await new Promise<void>((resolve) => {
            session.notifyWaiter = resolve;
          });
          continue;
        }

        const item = session.queue.shift()!;
        if (session.ttsConfig.provider === 'browser') {
          const err = await this.playBrowserUtterance(item.text, session.ttsConfig, session.runId);
          if (session.runId !== this.activeRunId) return;
          if (err) {
            finish(err);
            return;
          }
        } else if (useStreaming) {
          const err = await this.playMp3Stream(item.text, session);
          if (session.runId !== this.activeRunId) return;
          if (err) {
            finish(err);
            return;
          }
        } else {
          const res = await (item.synthPromise ?? synthesize(item.text));
          if (session.runId !== this.activeRunId) return;
          if (res.error || !res.audioBase64) {
            finish(res.error || 'TTS returned no audio.');
            return;
          }
          // Prefetch only the single next queued chunk while this one plays
          if (session.queue.length > 0 && !session.queue[0].synthPromise) {
            session.queue[0].synthPromise = synthesize(session.queue[0].text);
          }
          await this.playAudioBuffer(res.audioBase64, session);
          if (session.runId !== this.activeRunId) return;
        }
      }
      finish();
    } catch (err) {
      finish(err instanceof Error ? err.message : 'TTS playback failed.');
    }
  }

  public async speak(
    rawMarkdown: string,
    ttsConfig: TTSConfig,
    callbacks: TtsSpeakCallbacks = {}
  ): Promise<void> {
    const cleanText = prepareTextForSpeech(rawMarkdown);
    if (!cleanText) return;

    const runId = this.startStream(ttsConfig, callbacks);
    const chunks = ttsConfig.provider === 'browser' ? [cleanText] : splitIntoSpeechChunks(cleanText);
    for (const chunk of chunks) {
      this.pushStreamSentence(runId, chunk);
    }
    this.endStream(runId);
  }
}

export const ttsPlayer = new TtsPlayer();
