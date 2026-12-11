import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  EyeOff,
  FileText,
  Ghost,
  GripVertical,
  History,
  Maximize2,
  Mic,
  Minimize2,
  Paperclip,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  BUILT_IN_PERSONAS,
  DEFAULT_SCREEN_CAPTURE_PROMPT,
  DEFAULT_SETTINGS,
  isApiKeyOptional,
  PROVIDER_META,
  QUICK_ACTIONS,
} from '@shared/defaults';
import { detectDirectQuestion } from '@shared/questionDetector';
import { classifyDuringTts } from '@shared/ttsEchoFilter';
import type {
  AppSettings,
  ChatMessage,
  PersonaPreset,
  QuickAction,
  SecretStatusMap,
  SessionRecord,
  StealthStatus,
  ThinkingStep,
  TranscriptSegment,
} from '@shared/types';
import { AudioWaveform } from '../components/AudioWaveform';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { ThinkingTrace } from '../components/ThinkingTrace';
import { DualAudioEngine } from '../lib/audioEngine';
import { getBridge } from '../lib/bridge';
import { readAttachmentFile, type AttachedFile } from '../lib/fileReader';
import { ttsPlayer } from '../lib/ttsPlayer';
import { useSmoothText } from '../lib/useSmoothText';

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Stitches two consecutive transcript chunks from the same speaker cleanly:
 * - Strips trailing ellipsis ("...") from chunk-boundary cuts
 * - Deduplicates 1-2 repeated seam words (e.g. "more practice" + "practice and tips")
 */
function stitchTranscriptText(prevText: string, nextText: string): string {
  const a = prevText.trim().replace(/\.{3,}$/, '').trim();
  const b = nextText.trim();
  if (!a) return b;
  if (!b) return a;

  const aWords = a.split(/\s+/);
  const bWords = b.split(/\s+/);
  const norm = (w: string): string => w.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Check 2-word then 1-word overlap at the boundary
  for (const overlap of [2, 1]) {
    if (aWords.length >= overlap && bWords.length >= overlap) {
      const tail = aWords.slice(-overlap).map(norm).join(' ');
      const head = bWords.slice(0, overlap).map(norm).join(' ');
      if (tail && tail === head) {
        return `${a} ${bWords.slice(overlap).join(' ')}`.trim();
      }
    }
  }
  return `${a} ${b}`.trim();
}

function SmoothTranscriptBubble({
  verified,
  interim,
  isMe,
  live,
}: {
  verified: string;
  interim?: string;
  isMe: boolean;
  live: boolean;
}): React.JSX.Element {
  const smoothVerified = useSmoothText(verified, live);
  const smoothInterim = useSmoothText(interim ?? '', live);
  return (
    <div
      className={`animate-fade-up w-full rounded-[10px] border border-[var(--line-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed transition-colors duration-200 ${
        isMe ? 'bg-[var(--field)]' : 'bg-[var(--inset)]'
      }`}
    >
      <span className="break-words text-[var(--ink)]">
        {smoothVerified}
        {smoothInterim ? (
          <span className="italic text-[var(--ink-3)] transition-opacity duration-200">
            {smoothVerified ? ' ' : ''}
            {smoothInterim}
          </span>
        ) : null}
      </span>
    </div>
  );
}

export function HudApp(): React.JSX.Element {
  const bridge = useMemo(() => getBridge(), []);
  const audioEngineRef = useRef<DualAudioEngine | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const feedContentRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const lastScrollTopRef = useRef<number>(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [secrets, setSecrets] = useState<SecretStatusMap>({
    openai: false,
    anthropic: false,
    gemini: false,
    openrouter: false,
    deepgram: false,
    groq: false,
  });
  const [personas, setPersonas] = useState<PersonaPreset[]>(BUILT_IN_PERSONAS);
  const [stealthStatus, setStealthStatus] = useState<StealthStatus>({
    contentProtectionActive: true,
    clickThrough: false,
    visible: true,
    opacity: 0.96,
    platform: 'win32',
    encryptionAvailable: true,
  });

  const [expanded, setExpanded] = useState(false);
  const [tallMode, setTallMode] = useState(false);
  const [hudWidth, setHudWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('stealthit_hud_width'));
      if (Number.isFinite(saved) && saved >= 460 && saved <= 1280) return saved;
    } catch {
      // ignore
    }
    return 640;
  });
  const [customChatHeight, setCustomChatHeight] = useState<number | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historySessions, setHistorySessions] = useState<SessionRecord[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [fetchingHudModels, setFetchingHudModels] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [sessionId, setSessionId] = useState(() => makeId('session'));
  const [sessionCreatedAt, setSessionCreatedAt] = useState(() => Date.now());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [transcript, setTranscript] = useState<TranscriptSegment[]>([]);
  const [interimSegments, setInterimSegments] = useState<Record<string, TranscriptSegment>>({});

  const [inputValue, setInputValue] = useState('');
  const [pendingScreenshot, setPendingScreenshot] = useState<string | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [streamingRequestId, setStreamingRequestId] = useState<string | null>(null);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<string>('');

  // Live audio state
  const [isListening, setIsListening] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [listenSeconds, setListenSeconds] = useState(0);
  const [audioStatus, setAudioStatus] = useState<string>('');

  // Keep fresh refs for hotkey & stream callbacks
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const sessionCreatedAtRef = useRef(sessionCreatedAt);
  sessionCreatedAtRef.current = sessionCreatedAt;
  const streamingMsgIdRef = useRef<string | null>(streamingMessageId);
  streamingMsgIdRef.current = streamingMessageId;
  const streamingReqIdRef = useRef<string | null>(streamingRequestId);
  streamingReqIdRef.current = streamingRequestId;
  const streamStartedAtRef = useRef<number>(0);
  const autoAnswerTimerRef = useRef<number | null>(null);
  const lastAutoAnswerAtRef = useRef<number>(0);
  const answeredQuestionsRef = useRef<Set<string>>(new Set());
  const lastAnsweredBubbleRef = useRef<{ id: string; len: number }>({ id: '', len: 0 });
  const pendingAutoQuestionRef = useRef<string | null>(null);
  const speakingMsgIdRef = useRef<string | null>(speakingMsgId);
  speakingMsgIdRef.current = speakingMsgId;
  const autoSpeakNextReqRef = useRef<boolean>(false);
  const autoSpeakReqIdRef = useRef<string | null>(null);
  const streamTtsIdRef = useRef<number | null>(null);
  const streamTtsBufferRef = useRef<string>('');
  const hudWidthRef = useRef<number>(hudWidth);
  hudWidthRef.current = hudWidth;

  const activePersona = useMemo(
    () => personas.find((p) => p.id === settings.activePersonaId) ?? personas[0] ?? BUILT_IN_PERSONAS[0],
    [personas, settings.activePersonaId]
  );

  const activeProviderMeta = PROVIDER_META[settings.activeProvider];
  const activeProviderConfig = settings.providers[settings.activeProvider];
  const needsApiKey =
    activeProviderMeta.requiresKey &&
    settings.activeProvider !== 'ollama' &&
    !isApiKeyOptional(settings.activeProvider, activeProviderConfig) &&
    !secrets[settings.activeProvider];

  // Persist current session whenever messages or finalized transcript change
  const persistCurrentSession = useCallback(
    (nextMessages: ChatMessage[], nextTranscript: TranscriptSegment[]) => {
      if (nextMessages.length === 0 && nextTranscript.length === 0) return;
      const firstUserMsg = nextMessages.find((m) => m.role === 'user')?.content;
      const firstTranscript = nextTranscript[0]?.text;
      const rawTitle = firstUserMsg || firstTranscript || 'Live Session';
      const title = rawTitle.length > 56 ? `${rawTitle.slice(0, 56).trim()}…` : rawTitle;

      const record: SessionRecord = {
        id: sessionIdRef.current,
        title,
        createdAt: sessionCreatedAtRef.current,
        updatedAt: Date.now(),
        personaId: settingsRef.current.activePersonaId,
        messages: nextMessages,
        transcript: nextTranscript,
      };
      void bridge.saveSession(record);
    },
    [attachedFiles, bridge]
  );

  // Resize Electron HUD window seamlessly to match rendered glass card width & height
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let rafId = 0;
    const syncSize = (): void => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const targetHeight = Math.ceil(rect.height) + 12;
        void bridge.setHudSize(hudWidthRef.current, targetHeight);
      });
    };

    const observer = new ResizeObserver(syncSize);
    observer.observe(el);
    syncSize();

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [
    bridge,
    expanded,
    tallMode,
    hudWidth,
    customChatHeight,
    showTranscript,
    showHistory,
    showModelPicker,
    messages.length,
    pendingScreenshot,
    errorBanner,
  ]);

  // Sync Light/Dark theme class with persisted setting
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme !== 'light');
  }, [settings.theme]);

  // Listen timer
  useEffect(() => {
    if (!isListening) {
      setListenSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setListenSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isListening]);

  // Smooth stick-to-bottom scrolling: tracks content height changes cleanly without
  // fighting Chromium's native smooth-scroll animation on rapid streaming updates.
  useEffect(() => {
    if (!expanded) return;
    const scroller = messagesScrollRef.current;
    const content = feedContentRef.current;
    if (!scroller || !content) return;

    let rafId = 0;
    const pinIfNearBottom = (): void => {
      if (!isNearBottomRef.current) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        scroller.scrollTop = scroller.scrollHeight;
        lastScrollTopRef.current = scroller.scrollTop;
      });
    };

    const observer = new ResizeObserver(pinIfNearBottom);
    observer.observe(content);
    pinIfNearBottom();

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [expanded, showHistory]);

  // Keep pinned whenever new messages, streaming chunks, or transcript updates arrive
  useEffect(() => {
    if (!expanded || !isNearBottomRef.current) return;
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight;
      lastScrollTopRef.current = scroller.scrollTop;
      raf2 = requestAnimationFrame(() => {
        scroller.scrollTop = scroller.scrollHeight;
        lastScrollTopRef.current = scroller.scrollTop;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [expanded, messages, transcript, interimSegments]);

  // When expanding from collapsed state, jump straight to the latest message/transcript line
  useEffect(() => {
    if (!expanded) return;
    let raf2 = 0;
    const scrollToLatest = (): void => {
      if (messagesScrollRef.current) {
        messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
      }
    };
    const raf1 = requestAnimationFrame(() => {
      scrollToLatest();
      // Second frame catches post-animation / ResizeObserver layout
      raf2 = requestAnimationFrame(scrollToLatest);
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [expanded]);

  const handleToggleListen = useCallback(async () => {
    setErrorBanner(null);
    if (!audioEngineRef.current) {
      audioEngineRef.current = new DualAudioEngine();
    }

    if (audioEngineRef.current.isRunning()) {
      audioEngineRef.current.stop();
      ttsPlayer.stop();
      setSpeakingMsgId(null);
      autoSpeakReqIdRef.current = null;
      pendingAutoQuestionRef.current = null;
      if (autoAnswerTimerRef.current !== null) {
        window.clearTimeout(autoAnswerTimerRef.current);
        autoAnswerTimerRef.current = null;
      }
      setIsListening(false);
      setAudioLevel(0);
      setAudioStatus('');
      setInterimSegments({});
      return;
    }

    setIsListening(true);
    setExpanded(true);
    setShowTranscript(true);
    // Rely on verified text-based barge-in (immune to WASAPI loopback latency skew
    // and safe even if the chosen outputDeviceId happens to be the Windows default device).
    audioEngineRef.current.setTtsEnergyProbe(null);
    const scheduleAutoAnswerCheck = (delayMs: number): void => {
      if (!settingsRef.current.stt.autoAnswerQuestions) return;
      if (autoAnswerTimerRef.current !== null) {
        window.clearTimeout(autoAnswerTimerRef.current);
      }
      autoAnswerTimerRef.current = window.setTimeout(() => {
        autoAnswerTimerRef.current = null;
        if (!settingsRef.current.stt.autoAnswerQuestions) return;

        const latestThem = [...transcriptRef.current]
          .reverse()
          .find((t) => t.speaker === 'them');
        if (!latestThem) return;

        // Only inspect NEW text added since our last auto-answer on this bubble
        // so multi-question turns inside one bubble are never answered twice.
        const sameBubble = lastAnsweredBubbleRef.current.id === latestThem.id;
        const freshText = sameBubble
          ? latestThem.text.slice(lastAnsweredBubbleRef.current.len).trim()
          : latestThem.text;
        if (freshText.length < 12) return;

        const question = detectDirectQuestion(freshText, answeredQuestionsRef.current);
        if (!question) return;
        const normalizedQ = question.toLowerCase();
        if (answeredQuestionsRef.current.has(normalizedQ)) return;

        // If currently streaming or speaking TTS, queue the latest question so it fires right after
        if (streamingReqIdRef.current || ttsPlayer.isSpeaking()) {
          pendingAutoQuestionRef.current = question;
          return;
        }

        const now = Date.now();
        const remainingCooldown = 5000 - (now - lastAutoAnswerAtRef.current);
        if (remainingCooldown > 0) {
          pendingAutoQuestionRef.current = question;
          autoAnswerTimerRef.current = window.setTimeout(() => {
            autoAnswerTimerRef.current = null;
            flushPendingAutoQuestionRef.current();
          }, remainingCooldown + 100);
          return;
        }

        lastAnsweredBubbleRef.current = { id: latestThem.id, len: latestThem.text.length };
        dispatchAutoAnswerRef.current(question);
      }, delayMs);
    };

    await audioEngineRef.current.start(settingsRef.current.stt, {
      onBargeIn: () => {
        if (!ttsPlayer.isSpeaking() || settingsRef.current.tts.bargeIn === false) return;
        ttsPlayer.stop();
        setSpeakingMsgId(null);
        streamTtsIdRef.current = null;
        streamTtsBufferRef.current = '';
      },
      onTurnEnd: (speaker) => {
        if (speaker !== 'them' || !settingsRef.current.stt.autoAnswerQuestions) return;
        // Deepgram emitted speech_final / UtteranceEnd (or Whisper VAD finished a turn):
        // fire quickly after a tiny buffer so the final transcript line is in state.
        scheduleAutoAnswerCheck(settingsRef.current.stt.provider === 'deepgram' ? 280 : 350);
      },
      onTranscript: (seg) => {
        // Barge-In & TTS Self-Echo Guard: ALWAYS filter against StealthIt's own spoken text
        // during the 3.5s echo window (even if a named outputDeviceId happens to be the
        // Windows default playback device).
        if (seg.speaker === 'them' && ttsPlayer.isInEchoWindow()) {
          if (!seg.isFinal && ttsPlayer.isSpeaking()) {
            return;
          }
          const verdict = classifyDuringTts(seg.text, ttsPlayer.getRecentSpokenText());
          if (verdict === 'echo') {
            if (!seg.isFinal) {
              setInterimSegments((prev) => {
                if (!prev.them) return prev;
                const copy = { ...prev };
                delete copy.them;
                return copy;
              });
            }
            return;
          }
          if (verdict === 'backchannel' && ttsPlayer.isSpeaking()) {
            return;
          }
          if (
            verdict === 'barge-in' &&
            ttsPlayer.isSpeaking() &&
            settingsRef.current.tts.bargeIn !== false
          ) {
            ttsPlayer.stop();
            setSpeakingMsgId(null);
            streamTtsIdRef.current = null;
            streamTtsBufferRef.current = '';
          }
        }
        if (seg.isFinal) {
          setInterimSegments((prev) => {
            const copy = { ...prev };
            delete copy[seg.speaker];
            return copy;
          });
          setTranscript((prev) => {
            const wordsOf = (s: string): Set<string> =>
              new Set(
                s
                  .toLowerCase()
                  .replace(/[^a-z0-9 ]/g, ' ')
                  .split(/\s+/)
                  .filter((w) => w.length > 2)
              );

            const overlaps = (a: string, b: string): boolean => {
              const wa = wordsOf(a);
              const wb = wordsOf(b);
              if (wa.size === 0 || wb.size === 0) return false;
              let shared = 0;
              for (const w of wa) {
                if (wb.has(w)) {
                  shared++;
                } else if (w.length >= 4) {
                  for (const bw of wb) {
                    if (bw.length >= 4 && (bw.startsWith(w) || w.startsWith(bw))) {
                      shared++;
                      break;
                    }
                  }
                }
              }
              return shared >= Math.min(3, Math.min(wa.size, wb.size));
            };

            let working = [...prev];

            // Bidirectional echo dedup:
            // 1) If YOU arrives and overlaps the tail of a recent THEM bubble (even a long
            //    merged bubble whose start timestamp is >15s ago), drop it.
            if (seg.speaker === 'you') {
              const echoOfThem = working.slice(-4).some(
                (old) =>
                  old.speaker === 'them' &&
                  overlaps(old.text.slice(-320), seg.text)
              );
              if (echoOfThem) return prev;
            } else {
              // 2) If THEM arrives, purge any recent YOU echo fragments that overlap it.
              working = working.filter(
                (old) =>
                  !(
                    old.speaker === 'you' &&
                    seg.timestamp - old.timestamp < 20000 &&
                    overlaps(old.text, seg.text)
                  )
              );
            }

            // Keep ALL consecutive transcription between prompts inside one single clean bubble
            // (new bubble only starts after a prompt / AI message arrives).
            const last = working[working.length - 1];
            const lastMsgTs = messagesRef.current[messagesRef.current.length - 1]?.timestamp ?? 0;
            const interruptedByChat = last ? lastMsgTs > last.timestamp : false;
            if (last && !interruptedByChat) {
              working[working.length - 1] = {
                ...last,
                speaker: seg.speaker === 'them' ? 'them' : last.speaker,
                text: stitchTranscriptText(last.text, seg.text),
              };
            } else {
              working.push(seg);
            }

            const next = working.slice(-150);
            persistCurrentSession(messagesRef.current, next);
            return next;
          });

          // Fallback safety timer if `onTurnEnd` is delayed by steady background noise;
          // cancelled immediately whenever new interim words arrive or `onTurnEnd` fires.
          if (seg.speaker === 'them' && settingsRef.current.stt.autoAnswerQuestions) {
            scheduleAutoAnswerCheck(settingsRef.current.stt.provider === 'deepgram' ? 2400 : 450);
          }
        } else {
          // Drop mic interim echoes that duplicate live system audio
          if (seg.speaker === 'you') {
            const latestThemTail =
              (transcriptRef.current[transcriptRef.current.length - 1]?.text ?? '').slice(-240);
            const normA = seg.text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim();
            const normB = latestThemTail.toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
            if (normA.length >= 4 && normB.includes(normA)) {
              return;
            }
          }
          // Speaker is actively continuing to talk — cancel any pending Auto-Answer trigger!
          if (seg.speaker === 'them' && autoAnswerTimerRef.current !== null) {
            window.clearTimeout(autoAnswerTimerRef.current);
            autoAnswerTimerRef.current = null;
          }
          setInterimSegments((prev) => ({ ...prev, [seg.speaker]: seg }));
        }
      },
      onAudioLevel: (lvl) => setAudioLevel(lvl),
      onStatus: (st) => setAudioStatus(st),
      onError: (msg) => {
        setErrorBanner(msg);
        if (!audioEngineRef.current?.isRunning()) {
          setIsListening(false);
        }
      },
    });

    if (!audioEngineRef.current.isRunning()) {
      setIsListening(false);
    }
  }, [persistCurrentSession]);

  const handleAttachFiles = useCallback(async (fileList: FileList | File[]) => {
    setErrorBanner(null);
    const files = Array.from(fileList);
    for (const file of files) {
      try {
        const parsed = await readAttachmentFile(file);
        if (parsed.kind === 'image') {
          setPendingScreenshot(parsed.content);
        } else {
          setAttachedFiles((prev) => [...prev.slice(-3), parsed]);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : `Could not attach ${file.name}`);
      }
    }
  }, []);

  const handleCaptureScreen = useCallback(async (): Promise<string | null> => {
    try {
      setIsCapturing(true);
      setErrorBanner(null);
      const result = await bridge.captureScreen();
      if (!result) return null; // user cancelled region selection
      setPendingScreenshot(result.dataUrl);
      return result.dataUrl;
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Screen capture failed.');
      return null;
    } finally {
      setIsCapturing(false);
    }
  }, [bridge]);

  const sendPrompt = useCallback(
    async (opts: {
      prompt: string;
      screenshotDataUrl?: string | null;
      quickActionLabel?: string;
      historyOverride?: ChatMessage[];
    }) => {
      const cleanPrompt = opts.prompt.trim();
      const shouldAutoSpeak = autoSpeakNextReqRef.current;
      autoSpeakNextReqRef.current = false;
      if (!cleanPrompt) return;

      // Abort any in-flight stream cleanly
      if (streamingReqIdRef.current) {
        void bridge.abortAI(streamingReqIdRef.current);
      }

      setExpanded(true);
      setShowHistory(false);
      setErrorBanner(null);
      setEditingMsgId(null);
      // Always re-anchor to the bottom whenever a new prompt or auto-answer is triggered
      isNearBottomRef.current = true;

      const currentSettings = settingsRef.current;
      const filesToSend = attachedFiles;
      const steps: ThinkingStep[] = [];
      if (opts.screenshotDataUrl) {
        steps.push({
          id: 'screen',
          label: 'Captured active display',
          detail: 'in-memory',
          status: 'done',
        });
      }
      if (filesToSend.length > 0) {
        steps.push({
          id: 'files',
          label: `Attached ${filesToSend.length === 1 ? 'file' : `${filesToSend.length} files`}`,
          detail: filesToSend.map((f) => f.name).join(', '),
          status: 'done',
        });
      }
      if (transcriptRef.current.length > 0) {
        steps.push({
          id: 'transcript',
          label: 'Attached live transcript',
          detail: `${transcriptRef.current.length} lines`,
          status: 'done',
        });
      }
      if (
        currentSettings.attachUserContext !== false &&
        (currentSettings.userContext.trim() || (currentSettings.userContextFiles?.length ?? 0) > 0)
      ) {
        steps.push({
          id: 'context',
          label: 'Applied background context',
          status: 'done',
        });
      }
      steps.push({
        id: 'model',
        label: 'Generating response',
        detail: currentSettings.providers[currentSettings.activeProvider].model,
        status: 'active',
      });

      const fileContextBlock =
        filesToSend.length > 0
          ? filesToSend
              .map((f) => `--- Attached file: ${f.name} ---\n${f.content}`)
              .join('\n\n')
          : '';
      const finalPrompt = fileContextBlock
        ? `${cleanPrompt}\n\n${fileContextBlock}`
        : cleanPrompt;

      const userLabel =
        opts.quickActionLabel ??
        (filesToSend.length > 0
          ? `${cleanPrompt} [${filesToSend.map((f) => f.name).join(', ')}]`
          : cleanPrompt);

      const turnNow = Date.now();
      const userMsg: ChatMessage = {
        id: makeId('user'),
        role: 'user',
        content: userLabel,
        timestamp: turnNow,
        hasScreenshot: Boolean(opts.screenshotDataUrl),
        quickAction: opts.quickActionLabel,
      };
      const assistantMsgId = makeId('assistant');
      streamStartedAtRef.current = turnNow;
      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: turnNow + 1,
        thinkingSteps: steps,
      };

      const historyBefore = opts.historyOverride ?? messagesRef.current;
      // For fresh "Analyze screen" captures, send a clean history to the vision model
      // so earlier screenshots' answers never bleed into or confuse the new screen.
      const isFreshScreenScan =
        Boolean(opts.screenshotDataUrl) && opts.quickActionLabel === 'Analyze screen';
      const historyForModel = isFreshScreenScan ? [] : historyBefore;
      const nextMessages = [...historyBefore, userMsg, assistantPlaceholder];
      setMessages(nextMessages);
      setStreamingMessageId(assistantMsgId);
      setInputValue('');
      setPendingScreenshot(null);
      setAttachedFiles([]);

      try {
        const { requestId } = await bridge.askAI({
          sessionId: sessionIdRef.current,
          prompt: finalPrompt,
          screenshotDataUrl: opts.screenshotDataUrl ?? undefined,
          quickActionLabel: opts.quickActionLabel,
          transcript: transcriptRef.current,
          history: historyForModel,
        });
        if (shouldAutoSpeak) {
          autoSpeakReqIdRef.current = requestId;
        }
        setStreamingRequestId(requestId);
      } catch (err) {
        if (shouldAutoSpeak) {
          autoSpeakReqIdRef.current = null;
        }
        const message = err instanceof Error ? err.message : 'Failed to start AI request.';
        setErrorBanner(message);
        setStreamingMessageId(null);
        setStreamingRequestId(null);
      }
    },
    [attachedFiles, bridge]
  );

  const sendPromptRef = useRef(sendPrompt);
  sendPromptRef.current = sendPrompt;

  const getScreenPrompt = useCallback((): string => {
    const custom = settingsRef.current.screenCapturePrompt?.trim();
    return custom || DEFAULT_SCREEN_CAPTURE_PROMPT;
  }, []);

  const handleAskScreen = useCallback(async () => {
    setExpanded(true);
    const dataUrl = await handleCaptureScreen();
    if (!dataUrl) return;
    const userText = inputValue.trim();
    await sendPrompt({
      prompt: userText || getScreenPrompt(),
      screenshotDataUrl: dataUrl,
      quickActionLabel: userText ? undefined : 'Analyze screen',
    });
  }, [getScreenPrompt, handleCaptureScreen, inputValue, sendPrompt]);

  const handleQuickAction = useCallback(
    async (action: QuickAction) => {
      // Always capture a fresh screen when running a screenshot quick action
      const shot = action.includeScreenshot
        ? await handleCaptureScreen()
        : pendingScreenshot;
      if (action.includeScreenshot && !shot) return;
      await sendPrompt({
        prompt: action.includeScreenshot ? getScreenPrompt() : action.prompt,
        screenshotDataUrl: shot,
        quickActionLabel: action.label,
      });
    },
    [getScreenPrompt, handleCaptureScreen, pendingScreenshot, sendPrompt]
  );

  const handleQuickActionRef = useRef(handleQuickAction);
  handleQuickActionRef.current = handleQuickAction;

  const handleAskScreenRef = useRef(handleAskScreen);
  handleAskScreenRef.current = handleAskScreen;

  const handleToggleListenRef = useRef(handleToggleListen);
  handleToggleListenRef.current = handleToggleListen;

  const persistCurrentSessionRef = useRef(persistCurrentSession);
  persistCurrentSessionRef.current = persistCurrentSession;

  const dispatchAutoAnswer = useCallback((question: string) => {
    const normalizedQ = question.toLowerCase();
    if (answeredQuestionsRef.current.has(normalizedQ)) return;
    lastAutoAnswerAtRef.current = Date.now();
    answeredQuestionsRef.current.add(normalizedQ);
    pendingAutoQuestionRef.current = null;
    const voiceActive = Boolean(settingsRef.current.tts?.enabled);
    if (voiceActive) {
      autoSpeakNextReqRef.current = true;
    }
    void sendPromptRef.current({
      prompt: voiceActive
        ? `The other speaker just asked: "${question}"\n\nBased on the recent conversation transcript and my background context, give me a crisp, natural spoken response (plain conversational prose — no bullet lists, markdown headings, or code blocks). If this is a pure greeting or small talk, reply in 1 warm sentence with zero resume details. For behavioral or experience questions, give 3-4 natural sentences (~55-75 words) that explicitly state the situation and goal/stakes upfront, the concrete action I took, a specific outcome (never reuse the same metric from an earlier answer in this conversation), and a brief takeaway.`
        : `The other speaker just asked: "${question}"\n\nBased on the recent conversation transcript and my background context, give me the sharpest, most natural response I can say right now. Lead with a direct 1-2 sentence spoken answer, followed by 2-3 brief supporting bullets if helpful.`,
      quickActionLabel: voiceActive ? 'Autonomous reply' : 'Auto-answer',
    });
  }, []);

  const dispatchAutoAnswerRef = useRef(dispatchAutoAnswer);
  dispatchAutoAnswerRef.current = dispatchAutoAnswer;

  const flushPendingAutoQuestion = useCallback(() => {
    const queued = pendingAutoQuestionRef.current;
    if (!queued || !settingsRef.current.stt.autoAnswerQuestions) return;
    if (streamingReqIdRef.current || ttsPlayer.isSpeaking()) return;
    const remainingCooldown = 5000 - (Date.now() - lastAutoAnswerAtRef.current);
    if (remainingCooldown > 0) {
      if (autoAnswerTimerRef.current !== null) {
        window.clearTimeout(autoAnswerTimerRef.current);
      }
      autoAnswerTimerRef.current = window.setTimeout(() => {
        autoAnswerTimerRef.current = null;
        flushPendingAutoQuestionRef.current();
      }, remainingCooldown + 100);
      return;
    }
    dispatchAutoAnswerRef.current(queued);
  }, []);

  const flushPendingAutoQuestionRef = useRef(flushPendingAutoQuestion);
  flushPendingAutoQuestionRef.current = flushPendingAutoQuestion;

  const handleSpeakMessage = useCallback((msgId: string, text: string) => {
    if (speakingMsgIdRef.current === msgId) {
      ttsPlayer.stop();
      setSpeakingMsgId(null);
      return;
    }
    setErrorBanner(null);
    void ttsPlayer.speak(text, settingsRef.current.tts, {
      onStart: () => setSpeakingMsgId(msgId),
      onEnd: () => {
        setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
        // If a new question was queued while TTS was reading, answer it right after a brief breath
        if (pendingAutoQuestionRef.current) {
          window.setTimeout(() => flushPendingAutoQuestionRef.current(), 150);
        }
      },
      onError: (errMsg) => setErrorBanner(errMsg),
    });
  }, []);

  const handleSpeakMessageRef = useRef(handleSpeakMessage);
  handleSpeakMessageRef.current = handleSpeakMessage;

  const handleStopStreaming = useCallback(() => {
    ttsPlayer.stop();
    setSpeakingMsgId(null);
    autoSpeakReqIdRef.current = null;
    pendingAutoQuestionRef.current = null;
    if (streamingReqIdRef.current) {
      void bridge.abortAI(streamingReqIdRef.current);
      setStreamingRequestId(null);
      setStreamingMessageId(null);
    }
  }, [bridge]);

  const handleNewSession = useCallback(() => {
    if (streamingReqIdRef.current) {
      void bridge.abortAI(streamingReqIdRef.current);
    }
    if (audioEngineRef.current?.isRunning()) {
      audioEngineRef.current.stop();
    }
    ttsPlayer.stop();
    setSpeakingMsgId(null);
    autoSpeakReqIdRef.current = null;
    pendingAutoQuestionRef.current = null;
    answeredQuestionsRef.current.clear();
    lastAnsweredBubbleRef.current = { id: '', len: 0 };
    setIsListening(false);
    setAudioLevel(0);
    setAudioStatus('');
    setShowTranscript(false);
    setShowHistory(false);
    setStreamingRequestId(null);
    setStreamingMessageId(null);
    setMessages([]);
    setTranscript([]);
    setInterimSegments({});
    setPendingScreenshot(null);
    setAttachedFiles([]);
    setErrorBanner(null);
    setSessionId(makeId('session'));
    setSessionCreatedAt(Date.now());
  }, [bridge]);

  const handleToggleHistory = useCallback(() => {
    setShowHistory((prev) => {
      const next = !prev;
      if (next) {
        setLoadingHistory(true);
        setHistorySearch('');
        void bridge
          .getSessions()
          .then((list) => {
            setHistorySessions(
              [...list].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
            );
          })
          .finally(() => setLoadingHistory(false));
      }
      return next;
    });
  }, [bridge]);

  const handleResumeSession = useCallback(
    (session: SessionRecord) => {
      if (streamingReqIdRef.current) {
        void bridge.abortAI(streamingReqIdRef.current);
      }
      if (audioEngineRef.current?.isRunning()) {
        audioEngineRef.current.stop();
      }
      ttsPlayer.stop();
      setSpeakingMsgId(null);
      autoSpeakReqIdRef.current = null;
      pendingAutoQuestionRef.current = null;
      answeredQuestionsRef.current.clear();
      setIsListening(false);
      setAudioLevel(0);
      setAudioStatus('');
      setStreamingRequestId(null);
      setStreamingMessageId(null);
      setErrorBanner(null);
      setPendingScreenshot(null);
      setAttachedFiles([]);
      setEditingMsgId(null);
      setInterimSegments({});

      setSessionId(session.id);
      setSessionCreatedAt(session.createdAt);
      setMessages(session.messages ?? []);
      setTranscript(session.transcript ?? []);
      setShowTranscript((session.transcript?.length ?? 0) > 0);
      setShowHistory(false);
      setExpanded(true);

      requestAnimationFrame(() => {
        if (messagesScrollRef.current) {
          messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
        }
        inputRef.current?.focus();
      });
    },
    [bridge]
  );

  const filteredHistorySessions = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return historySessions;
    return historySessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.messages.some((m) => m.content.toLowerCase().includes(q)) ||
        s.transcript.some((t) => t.text.toLowerCase().includes(q))
    );
  }, [historySessions, historySearch]);

  const handleNewSessionRef = useRef(handleNewSession);
  handleNewSessionRef.current = handleNewSession;

  // Register loopback mute hook for TTS & stop audio/timers on HUD unmount
  useEffect(() => {
    ttsPlayer.registerMuteHook((muted) => {
      audioEngineRef.current?.setTtsMuted(muted);
    });
    return () => {
      if (autoAnswerTimerRef.current !== null) {
        window.clearTimeout(autoAnswerTimerRef.current);
      }
      ttsPlayer.stop();
      audioEngineRef.current?.stop();
    };
  }, []);

  // Initial load & IPC subscriptions (mount-only so typing never tears down listeners or audio)
  useEffect(() => {
    void (async () => {
      const [s, sec, p, st] = await Promise.all([
        bridge.getSettings(),
        bridge.getSecretStatus(),
        bridge.getPersonas(),
        bridge.getStealthStatus(),
      ]);
      setSettings(s);
      setSecrets(sec);
      setPersonas(p);
      setStealthStatus(st);
    })();

    const unsubChunk = bridge.onAIChunk(({ requestId, delta }) => {
      if (streamingReqIdRef.current && requestId !== streamingReqIdRef.current) return;
      const targetId = streamingMsgIdRef.current;
      if (!targetId) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === targetId ? { ...m, content: m.content + delta } : m))
      );

      // Live Stream-to-TTS: begin synthesizing Sentence 1 while the LLM is still streaming
      if (autoSpeakReqIdRef.current === requestId && settingsRef.current.tts?.enabled) {
        streamTtsBufferRef.current += delta;
        // Dispatch every complete sentence (merging very short lead-ins like "Sure." with the next)
        while (true) {
          const buf = streamTtsBufferRef.current;
          const boundaryRe = /[.!?](?=\s)/g;
          let cut = -1;
          let m: RegExpExecArray | null;
          while ((m = boundaryRe.exec(buf)) !== null) {
            if (m.index + 1 >= 28) {
              cut = m.index + 1;
              break;
            }
          }
          if (cut < 0) break;
          const sentence = buf.slice(0, cut).trim();
          streamTtsBufferRef.current = buf.slice(cut).replace(/^\s+/, '');
          if (!sentence) continue;
          if (streamTtsIdRef.current === null) {
            streamTtsIdRef.current = ttsPlayer.startStream(settingsRef.current.tts, {
              onStart: () => setSpeakingMsgId(targetId),
              onEnd: () => {
                setSpeakingMsgId((cur) => (cur === targetId ? null : cur));
                if (pendingAutoQuestionRef.current) {
                  window.setTimeout(() => flushPendingAutoQuestionRef.current(), 150);
                }
              },
              onError: (errMsg) => setErrorBanner(errMsg),
            });
          }
          ttsPlayer.pushStreamSentence(streamTtsIdRef.current, sentence);
        }
      }
    });

    const unsubDone = bridge.onAIDone(({ requestId, fullText }) => {
      if (streamingReqIdRef.current && requestId !== streamingReqIdRef.current) return;
      const targetId = streamingMsgIdRef.current;
      const elapsed = streamStartedAtRef.current ? Date.now() - streamStartedAtRef.current : undefined;
      const shouldAutoSpeak =
        autoSpeakReqIdRef.current === requestId && Boolean(settingsRef.current.tts?.enabled);
      if (autoSpeakReqIdRef.current === requestId) {
        autoSpeakReqIdRef.current = null;
      }
      setStreamingRequestId(null);
      setStreamingMessageId(null);

      setMessages((prev) => {
        const next = prev.map((m) => {
          if (m.id !== targetId) return m;
          const completedSteps = m.thinkingSteps?.map((s) => ({
            ...s,
            status: 'done' as const,
            label: s.id === 'model' ? 'Generated response' : s.label,
          }));
          return {
            ...m,
            content: fullText || m.content,
            thinkingSteps: completedSteps,
            durationMs: elapsed,
          };
        });
        persistCurrentSessionRef.current(next, transcriptRef.current);
        return next;
      });

      if (shouldAutoSpeak && targetId) {
        if (streamTtsIdRef.current !== null) {
          const tail = streamTtsBufferRef.current.trim();
          if (tail) {
            ttsPlayer.pushStreamSentence(streamTtsIdRef.current, tail);
          }
          ttsPlayer.endStream(streamTtsIdRef.current);
          streamTtsIdRef.current = null;
          streamTtsBufferRef.current = '';
        } else if (fullText.trim()) {
          streamTtsBufferRef.current = '';
          handleSpeakMessageRef.current(targetId, fullText);
        }
      } else {
        streamTtsIdRef.current = null;
        streamTtsBufferRef.current = '';
        if (pendingAutoQuestionRef.current) {
          window.setTimeout(() => flushPendingAutoQuestionRef.current(), 150);
        }
      }
    });

    const unsubError = bridge.onAIError(({ requestId, error }) => {
      if (streamingReqIdRef.current && requestId !== streamingReqIdRef.current) return;
      const targetId = streamingMsgIdRef.current;
      if (autoSpeakReqIdRef.current === requestId) {
        autoSpeakReqIdRef.current = null;
      }
      if (streamTtsIdRef.current !== null) {
        ttsPlayer.endStream(streamTtsIdRef.current);
        streamTtsIdRef.current = null;
      }
      streamTtsBufferRef.current = '';
      setStreamingRequestId(null);
      setStreamingMessageId(null);
      setErrorBanner(error);
      // Remove empty assistant placeholder on error
      if (targetId) {
        setMessages((prev) => prev.filter((m) => !(m.id === targetId && m.content.trim() === '')));
      }
    });

    const unsubSettings = bridge.onSettingsChanged((next) => {
      setSettings(next);
      void bridge.getSecretStatus().then(setSecrets);
      void bridge.getPersonas().then(setPersonas);
    });

    const unsubStealth = bridge.onStealthStatusChanged((status) => {
      setStealthStatus(status);
    });

    const unsubHotkey = bridge.onHotkey(({ action }) => {
      if (action === 'ask-screen') {
        void handleAskScreenRef.current();
      } else if (action === 'ask-assist') {
        const assistAction = QUICK_ACTIONS.find((a) => a.id === 'what-to-say') ?? QUICK_ACTIONS[0];
        if (assistAction) {
          void handleQuickActionRef.current(assistAction);
        }
      } else if (action === 'toggle-expand') {
        setExpanded((prev) => {
          const next = !prev;
          if (next) {
            window.setTimeout(() => inputRef.current?.focus(), 60);
          }
          return next;
        });
      } else if (action === 'toggle-listen') {
        void handleToggleListenRef.current();
      } else if (action === 'panic-clear') {
        handleNewSessionRef.current();
        setExpanded(false);
        setTallMode(false);
        void bridge.toggleVisibility();
      }
    });

    return () => {
      unsubChunk();
      unsubDone();
      unsubError();
      unsubSettings();
      unsubStealth();
      unsubHotkey();
    };
  }, [bridge]);

  const handleCopyMessage = (msg: ChatMessage): void => {
    void navigator.clipboard.writeText(msg.content);
    setCopiedMsgId(msg.id);
    window.setTimeout(() => setCopiedMsgId(null), 1500);
  };

  const handleSelectHudModel = useCallback(
    async (model: string) => {
      const activeId = settingsRef.current.activeProvider;
      const updated = await bridge.updateSettings({
        providers: {
          ...settingsRef.current.providers,
          [activeId]: {
            ...settingsRef.current.providers[activeId],
            model,
          },
        },
      });
      setSettings(updated);
      setShowModelPicker(false);
      setModelSearch('');
    },
    [attachedFiles, bridge]
  );

  const handleFetchHudModels = useCallback(async () => {
    setFetchingHudModels(true);
    try {
      const res = await bridge.fetchProviderModels(settingsRef.current.activeProvider);
      if (!res.ok && res.error) {
        setErrorBanner(res.error);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to fetch models.');
    } finally {
      setFetchingHudModels(false);
    }
  }, [bridge]);

  useEffect(() => {
    setModelSearch('');
  }, [settings.activeProvider]);

  const cachedProviderModels = settings.providers[settings.activeProvider].cachedModels ?? [];

  const availableHudModels = useMemo(() => {
    const base =
      cachedProviderModels.length > 0
        ? cachedProviderModels
        : [...activeProviderMeta.defaultModels];
    const current = settings.providers[settings.activeProvider].model;
    const merged = base.includes(current) ? base : [current, ...base];
    const q = modelSearch.trim().toLowerCase();
    return q ? merged.filter((m) => m.toLowerCase().includes(q)) : merged;
  }, [
    cachedProviderModels,
    activeProviderMeta.defaultModels,
    settings.providers,
    settings.activeProvider,
    modelSearch,
  ]);

  type FeedItem =
    | { kind: 'message'; id: string; timestamp: number; order: number; msg: ChatMessage; msgIndex: number }
    | { kind: 'transcript'; id: string; timestamp: number; order: number; seg: TranscriptSegment };

  const unifiedFeed = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = messages.map((msg, msgIndex) => ({
      kind: 'message',
      id: msg.id,
      timestamp: msg.timestamp,
      order: msgIndex,
      msg,
      msgIndex,
    }));
    if (showTranscript) {
      transcript.slice(-60).forEach((seg, idx) => {
        items.push({
          kind: 'transcript',
          id: `tr-${seg.id}`,
          timestamp: seg.timestamp,
          order: idx,
          seg,
        });
      });
    }
    items.sort((a, b) => a.timestamp - b.timestamp || a.order - b.order);
    return items;
  }, [messages, transcript, showTranscript]);

  const activeInterimList = useMemo(
    () => (showTranscript ? Object.values(interimSegments) : []),
    [showTranscript, interimSegments]
  );

  // Strict viewport-safe max height so long responses never push the HUD past the screen edge
  const availHeight = window.screen?.availHeight || 860;
  const availWidth = window.screen?.availWidth || 1440;
  const extraChrome =
    (showTranscript ? 32 : 0) +
    (pendingScreenshot || attachedFiles.length > 0 ? 58 : 0) +
    (needsApiKey ? 42 : 0) +
    (errorBanner ? 40 : 0);
  const hardMaxFeedHeight = Math.max(180, availHeight - 280 - extraChrome);
  const autoFeedHeight = tallMode
    ? hardMaxFeedHeight
    : Math.max(180, Math.min(Math.round(availHeight * 0.56), hardMaxFeedHeight));
  const maxFeedHeight =
    customChatHeight !== null
      ? Math.max(120, Math.min(customChatHeight, hardMaxFeedHeight))
      : autoFeedHeight;

  const startResizeDrag = (
    edge: 'left' | 'right' | 'bottom' | 'corner',
    e: React.PointerEvent<HTMLDivElement>
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.screenX;
    const startY = e.screenY;
    const startW = hudWidthRef.current;
    const startH =
      messagesScrollRef.current?.getBoundingClientRect().height || maxFeedHeight;
    const maxW = Math.min(1280, Math.max(640, availWidth - 40));

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.screenX - startX;
      const dy = ev.screenY - startY;

      if (edge === 'right' || edge === 'corner') {
        // HUD stays centered horizontally, so * 2 keeps the dragged edge locked 1:1 to cursor
        const nextW = Math.round(Math.max(460, Math.min(maxW, startW + dx * 2)));
        hudWidthRef.current = nextW;
        setHudWidth(nextW);
      } else if (edge === 'left') {
        const nextW = Math.round(Math.max(460, Math.min(maxW, startW - dx * 2)));
        hudWidthRef.current = nextW;
        setHudWidth(nextW);
      }

      if (edge === 'bottom' || edge === 'corner') {
        const nextH = Math.round(Math.max(120, Math.min(hardMaxFeedHeight, startH + dy)));
        setCustomChatHeight(nextH);
      }
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      try {
        window.localStorage.setItem('stealthit_hud_width', String(hudWidthRef.current));
      } catch {
        // ignore
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetHudSize = (): void => {
    hudWidthRef.current = 640;
    setHudWidth(640);
    setCustomChatHeight(null);
    try {
      window.localStorage.removeItem('stealthit_hud_width');
      window.localStorage.removeItem('stealthit_hud_chat_height');
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="flex w-full flex-col items-center px-1.5 pt-1 select-none transition-opacity duration-150"
      style={{ opacity: Math.min(1, Math.max(0.35, stealthStatus.opacity)) }}
    >
      <div ref={containerRef} className="flex w-full flex-col gap-2">
        {/* TOP FLOATING PILL BAR */}
        <div className="glass-pill drag-region flex h-[50px] w-full items-center justify-between gap-2 rounded-[14px] px-2.5">
          {/* Left: Drag grip + Listen + Ask */}
          <div className="flex items-center gap-1.5">
            <div
              className="flex h-7 w-5 items-center justify-center text-[var(--ink-3)]"
              title="Drag to reposition (or Ctrl+Arrow keys)"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </div>

            {/* Listen Toggle */}
            <button
              type="button"
              onClick={() => void handleToggleListen()}
              className="no-drag inline-flex h-8 cursor-pointer items-center gap-2 rounded-[9px] px-3 text-xs font-medium transition"
              style={{
                background: isListening ? 'var(--green-tint)' : 'var(--field)',
                color: isListening ? 'var(--green)' : 'var(--ink-2)',
              }}
              title="Toggle live system & mic listening (Ctrl+Shift+Space)"
            >
              {isListening ? (
                <>
                  <AudioWaveform level={audioLevel} active={isListening} />
                  <span className="font-mono text-[11px] tabular-nums">
                    {formatElapsed(listenSeconds)}
                  </span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>Listen</span>
                </>
              )}
            </button>

            {/* Primary Ask / Screen Trigger */}
            <button
              type="button"
              onClick={() => {
                if (!expanded) {
                  setExpanded(true);
                  window.setTimeout(() => inputRef.current?.focus(), 60);
                } else {
                  void handleAskScreen();
                }
              }}
              className="no-drag inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[9px] px-3 text-xs font-medium transition hover:opacity-90"
              style={{
                background: 'var(--accent-tint)',
                color: 'var(--accent-ink)',
              }}
              title="Ask AI or capture active screen (Ctrl+Enter)"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Assist</span>
            </button>
          </div>

          {/* Right: Persona/Model chip + Stealth badge + Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowModelPicker((prev) => !prev)}
              className="no-drag inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--field)] px-2 text-[11px] text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              title={`Switch model (${activeProviderMeta.label})`}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: needsApiKey ? 'var(--orange)' : 'var(--green)' }}
              />
              <span className="max-w-[85px] sm:max-w-[125px] truncate font-mono font-medium">
                {settings.providers[settings.activeProvider].model}
              </span>
              <ChevronDown
                className={`h-3 w-3 text-[var(--ink-3)] transition-transform ${
                  showModelPicker ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Stealth / Ghost Indicator */}
            <button
              type="button"
              onClick={() => void bridge.openDashboard('stealth')}
              className="no-drag inline-flex h-7 cursor-pointer items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition"
              style={
                stealthStatus.clickThrough
                  ? { background: 'var(--orange-tint)', color: 'var(--orange)' }
                  : stealthStatus.contentProtectionActive
                    ? { background: 'var(--green-tint)', color: 'var(--green)' }
                    : { background: 'var(--red-tint)', color: 'var(--red)' }
              }
              title={
                stealthStatus.clickThrough
                  ? 'Ghost Click-Through ON (Ctrl+Shift+T to disable)'
                  : stealthStatus.contentProtectionActive
                    ? 'Invisible to Zoom, Teams, Meet, Discord & OBS'
                    : 'Screen-share protection disabled'
              }
            >
              {stealthStatus.clickThrough ? (
                <Ghost className="h-3.5 w-3.5" />
              ) : stealthStatus.contentProtectionActive ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <ShieldOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">
                {stealthStatus.clickThrough
                  ? 'Ghost'
                  : stealthStatus.contentProtectionActive
                    ? 'Hidden'
                    : 'Visible'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="no-drag inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ink-3)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              title={expanded ? 'Collapse HUD (Ctrl+Shift+E)' : 'Expand HUD (Ctrl+Shift+E)'}
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {expanded && (
              <button
                type="button"
                onClick={() => {
                  setCustomChatHeight(null);
                  setTallMode((prev) => !prev);
                }}
                className="no-drag inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ink-3)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                title={tallMode ? 'Compact height' : 'Expand height for long answers'}
              >
                {tallMode ? (
                  <Minimize2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => void bridge.openDashboard()}
              className="no-drag inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ink-3)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              title="Open Stealth Dashboard (Ctrl+Shift+D)"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void bridge.toggleVisibility()}
              className="no-drag inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--ink-3)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              title="Hide HUD (Ctrl+\)"
            >
              <EyeOff className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* INLINE MODEL PICKER POPOVER */}
        <AnimatePresence initial={false}>
          {showModelPicker && (
            <motion.div
              key="hud-model-picker"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
              className="glass-panel no-drag flex w-full flex-col overflow-hidden rounded-2xl p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[var(--ink)]">
                    {activeProviderMeta.label} Models
                  </span>
                  <span className="rounded bg-[var(--field)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-3)]">
                    {availableHudModels.length}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {!needsApiKey && (
                    <button
                      type="button"
                      disabled={fetchingHudModels}
                      onClick={() => void handleFetchHudModels()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] font-medium transition hover:opacity-90 disabled:opacity-50"
                      style={{ background: 'var(--accent-tint)', color: 'var(--accent-ink)' }}
                    >
                      <RotateCw className={`h-3 w-3 ${fetchingHudModels ? 'animate-spin' : ''}`} />
                      <span>{fetchingHudModels ? 'Fetching…' : 'Fetch Models'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowModelPicker(false);
                      void bridge.openDashboard('providers');
                    }}
                    className="bui-btn cursor-pointer px-2 py-1 text-[11px] font-medium text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                  >
                    API Keys
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowModelPicker(false)}
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-3)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {(cachedProviderModels.length > 6 || modelSearch.length > 0) && (
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Filter models…"
                  className="w-full rounded-[8px] border border-[var(--line)] bg-[var(--inset)] px-2.5 py-1.5 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--accent)] focus:outline-none"
                />
              )}

              <div className="stealth-scroll grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                {availableHudModels.map((model) => {
                  const isCurrent = settings.providers[settings.activeProvider].model === model;
                  return (
                    <button
                      key={model}
                      type="button"
                      onClick={() => void handleSelectHudModel(model)}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left font-mono text-[11.5px] transition ${
                        isCurrent
                          ? 'bg-[var(--accent-tint)] font-semibold text-[var(--accent-ink)]'
                          : 'bg-[var(--field)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <span className="truncate">{model}</span>
                      {isCurrent && (
                        <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--green)' }} />
                      )}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* EXPANDABLE GLASS PANEL */}
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              key="hud-expanded"
              initial={{ opacity: 0, y: -6, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.985 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                if (e.dataTransfer.files?.length) {
                  void handleAttachFiles(e.dataTransfer.files);
                }
              }}
              className={`glass-panel no-drag relative flex w-full flex-col overflow-hidden rounded-2xl ${
                isDraggingFile ? 'ring-2 ring-[var(--accent)]' : ''
              }`}
            >
              {/* Sub-header: Quick actions + Notes toggle + New Session */}
              <div className="flex items-center justify-between gap-2 border-b border-[var(--line-soft)] px-3 py-2">
                <div className="flex items-center gap-1.5 overflow-x-auto stealth-scroll">
                  {QUICK_ACTIONS.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      disabled={Boolean(streamingRequestId)}
                      onClick={() => void handleQuickAction(action)}
                      title={
                        action.id === 'what-to-say'
                          ? 'What should I say? (Ctrl+Shift+Enter)'
                          : action.includeScreenshot
                            ? 'Analyze screen (Ctrl+Enter)'
                            : action.label
                      }
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[7px] bg-[var(--field)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40"
                    >
                      {action.includeScreenshot && (
                        <Camera className="h-3 w-3 text-[var(--accent)]" />
                      )}
                      <span>{action.label}</span>
                      {action.id === 'what-to-say' && (
                        <kbd className="rounded bg-[var(--surface)] px-1 py-px font-mono text-[9.5px] text-[var(--ink-3)]">
                          Ctrl+⇧+↵
                        </kbd>
                      )}
                    </button>
                  ))}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {(isListening || transcript.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setShowTranscript((prev) => !prev)}
                      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[6px] px-2 text-[11px] font-medium transition"
                      style={
                        showTranscript
                          ? { background: 'var(--green-tint)', color: 'var(--green)' }
                          : { background: 'var(--field)', color: 'var(--ink-2)' }
                      }
                      title={showTranscript ? 'Hide live transcript' : 'Show live transcript'}
                    >
                      <FileText className="h-3 w-3 shrink-0" />
                      <span>{showTranscript ? 'Hide Notes' : 'Notes'}</span>
                      {transcript.length > 0 && (
                        <span className="rounded-full bg-[var(--surface)] px-1.5 font-mono text-[10px] text-[var(--ink)]">
                          {transcript.length}
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleHistory}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[6px] px-2 text-[11px] font-medium transition"
                    style={
                      showHistory
                        ? { background: 'var(--accent-tint)', color: 'var(--accent-ink)' }
                        : { background: 'var(--field)', color: 'var(--ink-2)' }
                    }
                    title="Browse and resume past chats"
                  >
                    <History className="h-3 w-3 shrink-0" />
                    <span>History</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleNewSession}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[6px] bg-[var(--field)] px-2 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                    title="Start a new chat session"
                  >
                    <Plus className="h-3 w-3 shrink-0" />
                    <span>New</span>
                  </button>
                </div>
              </div>

              {/* In-HUD Chat History Browser (click any session to resume & continue chatting) */}
              {showHistory && (
                <div className="flex flex-col border-b border-[var(--line-soft)] bg-[var(--canvas)]">
                  <div className="flex items-center gap-2 border-b border-[var(--line-soft)] px-3 py-2">
                    <Search className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Search past chats & transcripts…"
                      autoFocus
                      className="min-w-0 flex-1 bg-transparent text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void bridge.openDashboard('sessions')}
                      className="shrink-0 cursor-pointer rounded-[6px] bg-[var(--field)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                    >
                      Manage
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowHistory(false)}
                      className="shrink-0 cursor-pointer rounded p-0.5 text-[var(--ink-3)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                      title="Close history"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div
                    className="stealth-scroll overflow-y-auto p-2 space-y-1"
                    style={{ maxHeight: `${maxFeedHeight}px` }}
                  >
                    {loadingHistory ? (
                      <p className="py-6 text-center text-xs text-[var(--ink-3)]">
                        Loading saved chats…
                      </p>
                    ) : filteredHistorySessions.length === 0 ? (
                      <p className="py-6 text-center text-xs text-[var(--ink-3)]">
                        {historySearch.trim()
                          ? 'No matching chats found.'
                          : 'No saved chats yet. Your conversations save automatically.'}
                      </p>
                    ) : (
                      filteredHistorySessions.slice(0, 40).map((s) => {
                        const isCurrent = s.id === sessionId;
                        const ts = new Date(s.updatedAt || s.createdAt);
                        const timeLabel = ts.toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                        });
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleResumeSession(s)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left transition ${
                              isCurrent
                                ? 'bg-[var(--accent-tint)] text-[var(--ink)] ring-1 ring-[var(--accent)]/40'
                                : 'bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--hover)]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium">{s.title}</div>
                              <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--ink-3)]">
                                <span>{timeLabel}</span>
                                {s.messages.length > 0 && (
                                  <span>{s.messages.length} msgs</span>
                                )}
                                {s.transcript.length > 0 && (
                                  <span>{s.transcript.length} notes</span>
                                )}
                              </div>
                            </div>
                            {isCurrent && (
                              <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-ink)]">
                                Current
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* API Key Setup Hint */}
              {needsApiKey && (
                <div className="flex items-center justify-between gap-2 border-b border-amber-400/20 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                  <span>
                    Add your <strong>{activeProviderMeta.label}</strong> API key (or switch to local
                    Ollama) to start getting instant answers.
                  </span>
                  <button
                    type="button"
                    onClick={() => void bridge.openDashboard('providers')}
                    className="shrink-0 rounded-lg bg-amber-400/20 px-2.5 py-1 font-medium text-amber-100 ring-1 ring-amber-400/40 hover:bg-amber-400/30"
                  >
                    Configure
                  </button>
                </div>
              )}

              {/* Error Banner */}
              {errorBanner && (
                <div className="flex items-center justify-between gap-2 border-b border-rose-500/25 bg-rose-500/12 px-3.5 py-2 text-xs text-rose-200">
                  <span className="break-words">{errorBanner}</span>
                  <button
                    type="button"
                    onClick={() => setErrorBanner(null)}
                    className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-white/10"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Compact Live Listening status bar (non-pinned; transcript lines flow inside the unified chat below) */}
              {!showHistory && showTranscript && (
                <div className="flex items-center justify-between border-b border-[var(--line-soft)] bg-[var(--inset)] px-3.5 py-1.5 text-[10.5px] uppercase tracking-wider text-[var(--ink-3)]">
                  <span className="inline-flex items-center gap-1.5">
                    {isListening && (
                      <span
                        className="h-1.5 w-1.5 rounded-full animate-pulse"
                        style={{ background: 'var(--green)' }}
                      />
                    )}
                    {isListening ? audioStatus || 'Live Listening' : 'Audio Transcript'}
                  </span>
                  <div className="flex items-center gap-2 normal-case">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !settings.stt.autoAnswerQuestions;
                        void bridge
                          .updateSettings({
                            stt: { ...settings.stt, autoAnswerQuestions: next },
                          })
                          .then(setSettings);
                      }}
                      title="Automatically detect & answer questions from the other speaker without clicking"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium transition"
                      style={
                        settings.stt.autoAnswerQuestions
                          ? { background: 'var(--green-tint)', color: 'var(--green)' }
                          : { background: 'var(--field)', color: 'var(--ink-3)' }
                      }
                    >
                      <Zap className="h-2.5 w-2.5" />
                      <span>
                        {settings.stt.autoAnswerQuestions ? 'Auto-Answer On' : 'Auto-Answer Off'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !settings.tts.enabled;
                        if (!next) {
                          ttsPlayer.stop();
                          setSpeakingMsgId(null);
                        }
                        void bridge
                          .updateSettings({
                            tts: { ...settings.tts, enabled: next },
                            ...(next
                              ? { stt: { ...settings.stt, autoAnswerQuestions: true } }
                              : {}),
                          })
                          .then(setSettings);
                      }}
                      title="Autonomous Voice Mode: automatically read AI answers out loud via your selected TTS voice"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium transition"
                      style={
                        settings.tts.enabled
                          ? { background: 'var(--accent-tint)', color: 'var(--accent-ink)' }
                          : { background: 'var(--field)', color: 'var(--ink-3)' }
                      }
                    >
                      <Volume2 className="h-2.5 w-2.5" />
                      <span>{settings.tts.enabled ? 'Voice On' : 'Voice Off'}</span>
                    </button>
                    {speakingMsgId && (
                      <button
                        type="button"
                        onClick={() => {
                          ttsPlayer.stop();
                          setSpeakingMsgId(null);
                        }}
                        title="Stop speaking"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-400 transition hover:bg-rose-500/25"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                        <span>Stop</span>
                      </button>
                    )}
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--ink-3)]">
                      <kbd className="rounded bg-[var(--field)] px-1.5 py-px font-mono text-[9.5px] text-[var(--ink-2)]">
                        Ctrl+⇧+↵
                      </kbd>
                      <span>What to say</span>
                    </span>
                    {transcript.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTranscript([])}
                        className="inline-flex cursor-pointer items-center gap-1 text-[var(--ink-3)] hover:text-[var(--ink)]"
                      >
                        <Trash2 className="h-3 w-3" />
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Unified Chronological Chat & Live Transcript Stream */}
              {!showHistory && (
              <div
                ref={messagesScrollRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                  if (distFromBottom < 60) {
                    isNearBottomRef.current = true;
                  } else if (el.scrollTop < lastScrollTopRef.current - 4) {
                    // Only disengage auto-scroll when the user actively scrolls upward
                    isNearBottomRef.current = false;
                  }
                  lastScrollTopRef.current = el.scrollTop;
                }}
                className="stealth-scroll min-h-[92px] overflow-y-auto px-3.5 py-3"
                style={
                  customChatHeight !== null
                    ? { height: `${maxFeedHeight}px` }
                    : { maxHeight: `${maxFeedHeight}px` }
                }
              >
                <div ref={feedContentRef} className="space-y-2.5">
                {unifiedFeed.length === 0 && activeInterimList.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-4 text-center">
                    {showTranscript ? (
                      <p className="text-xs text-[var(--ink-3)]">
                        Waiting for speech… Meeting audio and your mic will appear here.
                      </p>
                    ) : (
                      <>
                        <p className="text-xs font-medium text-[var(--ink-2)]">
                          {activePersona.name} ready · {activeProviderMeta.label}
                        </p>
                        <p className="mt-1 text-[11.5px] text-[var(--ink-3)]">
                          Press{' '}
                          <kbd className="rounded bg-[var(--field)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-2)]">
                            Ctrl+Enter
                          </kbd>{' '}
                          to snap your screen,{' '}
                          <kbd className="rounded bg-[var(--field)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-2)]">
                            Ctrl+Shift+Enter
                          </kbd>{' '}
                          for live assist, or ask below.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    {unifiedFeed.map((item, feedIdx) => {
                      if (item.kind === 'transcript') {
                        const seg = item.seg;
                        const isMe = seg.speaker === 'you';
                        const isLastItem = feedIdx === unifiedFeed.length - 1;
                        const inlineInterim = isLastItem
                          ? interimSegments.them ?? interimSegments.you
                          : undefined;
                        return (
                          <SmoothTranscriptBubble
                            key={item.id}
                            verified={seg.text}
                            interim={inlineInterim?.text}
                            isMe={isMe}
                            live={isLastItem && isListening}
                          />
                        );
                      }

                      const { msg, msgIndex } = item;
                      const isStreamingThis = msg.id === streamingMessageId;
                    if (msg.role === 'user') {
                      const isEditingThis = editingMsgId === msg.id;
                      return (
                        <div key={msg.id} className="animate-fade-up group flex flex-col items-end gap-1">
                          {isEditingThis ? (
                            <div className="w-full max-w-[92%] space-y-1.5 rounded-[10px] border border-[var(--accent)] bg-[var(--surface)] p-2">
                              <textarea
                                rows={2}
                                autoFocus
                                value={editingDraft}
                                onChange={(e) => setEditingDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setEditingMsgId(null);
                                  } else if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    if (editingDraft.trim()) {
                                      void sendPrompt({
                                        prompt: editingDraft.trim(),
                                        historyOverride: messages.slice(0, msgIndex),
                                      });
                                    }
                                  }
                                }}
                                className="w-full resize-none bg-transparent text-xs text-[var(--ink)] focus:outline-none"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingMsgId(null)}
                                  className="cursor-pointer rounded-[6px] bg-[var(--field)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--hover)]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={!editingDraft.trim() || Boolean(streamingRequestId)}
                                  onClick={() => {
                                    if (editingDraft.trim()) {
                                      void sendPrompt({
                                        prompt: editingDraft.trim(),
                                        historyOverride: messages.slice(0, msgIndex),
                                      });
                                    }
                                  }}
                                  className="cursor-pointer rounded-[6px] px-2.5 py-1 text-[10.5px] font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
                                  style={{ background: 'var(--accent)' }}
                                >
                                  Save &amp; Resend
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex max-w-[92%] items-center gap-1.5">
                              <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(msg)}
                                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] bg-[var(--field)] text-[var(--ink-3)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                                  title="Copy message"
                                >
                                  {copiedMsgId === msg.id ? (
                                    <Check className="h-3 w-3" style={{ color: 'var(--green)' }} />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(streamingRequestId)}
                                  onClick={() => {
                                    setEditingMsgId(msg.id);
                                    setEditingDraft(msg.content);
                                  }}
                                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] bg-[var(--field)] text-[var(--ink-3)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40"
                                  title="Edit & resend"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              </div>
                              <div
                                className="inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-medium"
                                style={{
                                  background: 'var(--accent-tint)',
                                  color: 'var(--accent-ink)',
                                }}
                              >
                                {msg.hasScreenshot && <Camera className="h-3 w-3 shrink-0" />}
                                <span className="break-words">{msg.content}</span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={msg.id}
                        className="animate-fade-up group relative rounded-[10px] border border-[var(--line-soft)] bg-[var(--surface)] px-3.5 py-2.5"
                      >
                        <ThinkingTrace
                          steps={msg.thinkingSteps ?? []}
                          isStreaming={isStreamingThis}
                          hasContent={Boolean(msg.content)}
                          durationMs={msg.durationMs}
                        />

                        {(msg.content || !isStreamingThis) && (
                          <MarkdownRenderer
                            content={msg.content || '…'}
                            streaming={isStreamingThis}
                          />
                        )}

                        {!isStreamingThis && msg.content && (
                          <div className="mt-2.5 flex items-center gap-1.5 border-t border-[var(--line-soft)] pt-2">
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(msg)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] bg-[var(--field)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="h-3 w-3" style={{ color: 'var(--green)' }} />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSpeakMessage(msg.id, msg.content)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-0.5 text-[10.5px] font-medium transition"
                              style={
                                speakingMsgId === msg.id
                                  ? { background: 'var(--accent-tint)', color: 'var(--accent-ink)' }
                                  : { background: 'var(--field)', color: 'var(--ink-2)' }
                              }
                              title={speakingMsgId === msg.id ? 'Stop speaking' : 'Read answer aloud'}
                            >
                              {speakingMsgId === msg.id ? (
                                <>
                                  <Square className="h-2.5 w-2.5 fill-current" />
                                  <span>Stop</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="h-3 w-3" />
                                  <span>Speak</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(streamingRequestId)}
                              onClick={() =>
                                void sendPrompt({
                                  prompt:
                                    'Tighten your previous answer into 2-3 ultra-short spoken bullet points I can say out loud right now.',
                                  quickActionLabel: 'Shorter',
                                })
                              }
                              className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] bg-[var(--field)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40"
                            >
                              <Minimize2 className="h-3 w-3" />
                              <span>Shorter</span>
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(streamingRequestId)}
                              onClick={() => {
                                const lastUser = [...messages]
                                  .reverse()
                                  .find((m) => m.role === 'user');
                                if (lastUser) {
                                  void sendPrompt({
                                    prompt: lastUser.content,
                                    quickActionLabel: 'Regenerate',
                                  });
                                }
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] bg-[var(--field)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40"
                            >
                              <RotateCw className="h-3 w-3" />
                              <span>Retry</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                    })}
                    {activeInterimList
                      .filter(() => {
                        const lastItem = unifiedFeed[unifiedFeed.length - 1];
                        return lastItem?.kind !== 'transcript';
                      })
                      .slice(0, 1)
                      .map((seg) => (
                        <SmoothTranscriptBubble
                          key={`interim-${seg.speaker}`}
                          verified=""
                          interim={seg.text}
                          isMe={seg.speaker === 'you'}
                          live={isListening}
                        />
                      ))}
                  </>
                )}
                <div ref={messagesEndRef} />
                </div>
              </div>
              )}

              {/* Inline Persona Switcher & Live Context Chips */}
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line-soft)] bg-[var(--canvas)] px-3 py-1.5 text-[10.5px]">
                {personas.map((persona) => {
                  const isActive = persona.id === activePersona.id;
                  return (
                    <button
                      key={persona.id}
                      type="button"
                      onClick={() => {
                        void bridge
                          .updateSettings({ activePersonaId: persona.id })
                          .then(setSettings);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-0.5 font-medium transition"
                      style={
                        isActive
                          ? {
                              background: 'var(--accent-tint)',
                              color: 'var(--accent-ink)',
                              boxShadow: '0 0 0 1px var(--accent)',
                            }
                          : {
                              background: 'var(--surface)',
                              color: 'var(--ink-2)',
                              boxShadow: 'var(--shadow-btn)',
                            }
                      }
                      title={persona.tagline}
                    >
                      {isActive && <Sparkles className="h-2.5 w-2.5" />}
                      <span>{persona.name}</span>
                    </button>
                  );
                })}

                {(settings.userContext.trim().length > 0 || (settings.userContextFiles?.length ?? 0) > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextAttach = settings.attachUserContext === false;
                      void bridge
                        .updateSettings({ attachUserContext: nextAttach })
                        .then(setSettings);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-0.5 font-medium transition"
                    style={
                      settings.attachUserContext !== false
                        ? { background: 'var(--accent-tint)', color: 'var(--accent-ink)' }
                        : {
                            background: 'var(--surface)',
                            color: 'var(--ink-3)',
                            boxShadow: 'var(--shadow-btn)',
                          }
                    }
                    title={
                      settings.attachUserContext !== false
                        ? 'Background context attached — click to disable for general questions'
                        : 'Background context off — click to re-attach'
                    }
                  >
                    <FileText className="h-2.5 w-2.5" />
                    <span className={settings.attachUserContext === false ? 'line-through' : ''}>
                      {settings.attachUserContext !== false ? 'Context On' : 'Context Off'}
                    </span>
                  </button>
                )}

                {transcript.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTranscript((prev) => !prev)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-0.5 font-medium transition"
                    style={{ background: 'var(--green-tint)', color: 'var(--green)' }}
                    title="Toggle live transcript strip"
                  >
                    <Mic className="h-2.5 w-2.5" />
                    <span>{transcript.length} transcript lines</span>
                  </button>
                )}

                {attachedFiles.map((file) => (
                  <span
                    key={file.id}
                    className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 font-medium"
                    style={{ background: 'var(--accent-tint)', color: 'var(--accent-ink)' }}
                  >
                    <Paperclip className="h-2.5 w-2.5" />
                    <span className="max-w-[130px] truncate">{file.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachedFiles((prev) => prev.filter((f) => f.id !== file.id))
                      }
                      className="ml-0.5 cursor-pointer rounded hover:opacity-75"
                      title={`Remove ${file.name}`}
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}

                {pendingScreenshot && (
                  <span
                    className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 font-medium"
                    style={{ background: 'var(--accent-tint)', color: 'var(--accent-ink)' }}
                  >
                    <Camera className="h-2.5 w-2.5" />
                    <span>Screen attached</span>
                    <button
                      type="button"
                      onClick={() => setPendingScreenshot(null)}
                      className="ml-0.5 cursor-pointer rounded hover:opacity-75"
                      title="Remove screenshot"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
              </div>

              {/* Prompt Composer */}
              <div className="flex items-end gap-1.5 border-t border-[var(--line-soft)] bg-[var(--inset)] px-3 py-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".txt,.md,.csv,.json,.pdf,.docx,.ts,.tsx,.js,.jsx,.py,.go,.rs,.java,.cs,.sql,.yaml,.yml,.xml,.log,.html,.css,image/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleAttachFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] transition"
                  style={
                    attachedFiles.length > 0
                      ? { background: 'var(--accent-tint)', color: 'var(--accent-ink)' }
                      : { background: 'var(--field)', color: 'var(--ink-2)' }
                  }
                  title="Attach file or image (or drag & drop / Ctrl+V paste)"
                >
                  <Paperclip className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  disabled={isCapturing}
                  onClick={() => void handleCaptureScreen()}
                  className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] transition"
                  style={
                    pendingScreenshot
                      ? { background: 'var(--accent-tint)', color: 'var(--accent-ink)' }
                      : { background: 'var(--field)', color: 'var(--ink-2)' }
                  }
                  title="Attach active screen snapshot (zero temp files)"
                >
                  <Camera className="h-4 w-4" />
                </button>

                <textarea
                  ref={inputRef}
                  rows={1}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onPaste={(e) => {
                    const items = Array.from(e.clipboardData?.items ?? []);
                    const imageFiles = items
                      .filter((item) => item.type.startsWith('image/'))
                      .map((item) => item.getAsFile())
                      .filter((f): f is File => f !== null);
                    if (imageFiles.length > 0) {
                      e.preventDefault();
                      void handleAttachFiles(imageFiles);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (inputValue.trim() || pendingScreenshot || attachedFiles.length > 0) {
                        void sendPrompt({
                          prompt:
                            inputValue.trim() ||
                            (pendingScreenshot
                              ? getScreenPrompt()
                              : 'Analyze the attached file(s) and summarize the key points.'),
                          screenshotDataUrl: pendingScreenshot,
                        });
                      }
                    }
                  }}
                  placeholder="Ask anything, paste an image (Ctrl+V), or drop a file…"
                  className="max-h-24 flex-1 resize-none bg-transparent py-1.5 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
                />

                {streamingRequestId ? (
                  <button
                    type="button"
                    onClick={handleStopStreaming}
                    className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-[9px] px-3 text-xs font-medium transition"
                    style={{ background: 'var(--red-tint)', color: 'var(--red)' }}
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!inputValue.trim() && !pendingScreenshot && attachedFiles.length === 0}
                    onClick={() =>
                      void sendPrompt({
                        prompt:
                          inputValue.trim() ||
                          (pendingScreenshot
                            ? getScreenPrompt()
                            : 'Analyze the attached file(s) and summarize the key points.'),
                        screenshotDataUrl: pendingScreenshot,
                      })
                    }
                    className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] text-white transition hover:opacity-90 disabled:opacity-35"
                    style={{ background: 'var(--accent)' }}
                    title="Send prompt"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Frameless Drag-Resize Handles (keeps Windows 11 transparency intact; double-click resets size) */}
              <div
                onPointerDown={(e) => startResizeDrag('left', e)}
                onDoubleClick={resetHudSize}
                title="Drag to resize width · Double-click to reset"
                className="no-drag absolute inset-y-2 left-0 z-20 w-1.5 cursor-ew-resize"
              />
              <div
                onPointerDown={(e) => startResizeDrag('right', e)}
                onDoubleClick={resetHudSize}
                title="Drag to resize width · Double-click to reset"
                className="no-drag absolute inset-y-2 right-0 z-20 w-1.5 cursor-ew-resize"
              />
              <div
                onPointerDown={(e) => startResizeDrag('bottom', e)}
                onDoubleClick={resetHudSize}
                title="Drag to resize height · Double-click to reset"
                className="no-drag absolute inset-x-3 bottom-0 z-20 h-1.5 cursor-ns-resize"
              />
              <div
                onPointerDown={(e) => startResizeDrag('corner', e)}
                onDoubleClick={resetHudSize}
                title="Drag to resize · Double-click to reset"
                className="no-drag absolute right-0 bottom-0 z-30 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-1 text-[var(--ink-3)] opacity-40 transition hover:opacity-100"
              >
                <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden="true">
                  <path d="M7 1L1 7M7 4.5L4.5 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
