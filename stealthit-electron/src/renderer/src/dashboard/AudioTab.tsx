import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, Lock, Mic, Radio, RefreshCw, Server, Square, Volume2 } from 'lucide-react';
import { TTS_VOICES } from '@shared/defaults';
import type {
  AppSettings,
  SecretKeyName,
  SecretStatusMap,
  STTProviderId,
  TTSProviderId,
} from '@shared/types';
import { InfoTooltip } from '../components/InfoTooltip';
import { getBridge } from '../lib/bridge';
import { ttsPlayer } from '../lib/ttsPlayer';

function CopyableCommand({ command }: { command: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false);

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(command);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-[var(--line-soft)] bg-[var(--inset)] px-2.5 py-1.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[10.5px] text-[var(--ink)] select-all">
        {command}
      </code>
      <button
        type="button"
        onClick={handleCopy}
        title={copied ? 'Copied!' : 'Copy command'}
        aria-label={copied ? 'Copied command' : 'Copy command'}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--field)] px-2 py-1 text-[10px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)]"
      >
        {copied ? (
          <>
            <Check className="h-3 w-3 text-[var(--green)]" />
            <span className="text-[var(--green)]">Copied</span>
          </>
        ) : (
          <>
            <Copy className="h-3 w-3" />
            <span>Copy</span>
          </>
        )}
      </button>
    </div>
  );
}

interface AudioTabProps {
  settings: AppSettings;
  secrets: SecretStatusMap;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onSecretsChanged: (next: SecretStatusMap) => void;
}

const STT_OPTIONS: Array<{
  id: STTProviderId;
  title: string;
  badge: string;
  desc: string;
  defaultModel: string;
  secretKey?: SecretKeyName;
  sharedProviderLabel?: string;
}> = [
  {
    id: 'deepgram',
    title: 'Deepgram Live',
    badge: 'Real-Time',
    desc: 'Instant word-by-word live captions with automatic punctuation as people speak.',
    defaultModel: 'nova-3',
    secretKey: 'deepgram',
  },
  {
    id: 'groq-whisper',
    title: 'Groq Whisper',
    badge: 'Free Tier',
    desc: 'Ultra-fast speech-to-text with a generous free tier (up to 8 hrs/day).',
    defaultModel: 'whisper-large-v3-turbo',
    secretKey: 'groq',
  },
  {
    id: 'openai-whisper',
    title: 'OpenAI Whisper',
    badge: 'Uses OpenAI Key',
    desc: 'High-accuracy transcription powered by your saved OpenAI API key.',
    defaultModel: 'whisper-1',
    secretKey: 'openai',
    sharedProviderLabel: 'OpenAI',
  },
  {
    id: 'gemini-audio',
    title: 'Google Gemini Audio',
    badge: 'Uses Gemini Key',
    desc: 'Native multimodal audio transcription powered by your saved Google Gemini API key.',
    defaultModel: 'gemini-flash-latest',
    secretKey: 'gemini',
    sharedProviderLabel: 'Google Gemini',
  },
  {
    id: 'local-whisper',
    title: 'Local Offline Server',
    badge: '100% Offline',
    desc: 'Send audio to a local transcription server running on your own computer.',
    defaultModel: 'Systran/faster-whisper-base.en',
  },
];

const LOCAL_WHISPER_MODELS: Array<{ id: string; label: string }> = [
  { id: 'Systran/faster-whisper-base.en', label: 'faster-whisper-base.en — Best on CPU (Fast & Accurate, English)' },
  { id: 'Systran/faster-whisper-tiny.en', label: 'faster-whisper-tiny.en — Ultra-Fast CPU (Older laptops, English)' },
  { id: 'Systran/faster-whisper-base', label: 'faster-whisper-base — Fast CPU (Multilingual)' },
  { id: 'Systran/faster-whisper-small.en', label: 'faster-whisper-small.en — Higher Accuracy (Fast CPU / GPU, English)' },
  { id: 'Systran/faster-whisper-small', label: 'faster-whisper-small — Higher Accuracy (Fast CPU / GPU, Multilingual)' },
  { id: 'Systran/faster-whisper-medium.en', label: 'faster-whisper-medium.en — GPU Recommended (Heavy on CPU, English)' },
  { id: 'Systran/faster-whisper-large-v3', label: 'faster-whisper-large-v3 — GPU Only (Highest Accuracy, Multilingual)' },
];

const STT_MODEL_PRESETS: Record<STTProviderId, Array<{ id: string; label: string }>> = {
  deepgram: [
    { id: 'nova-3', label: 'nova-3 — Newest, highest accuracy (Recommended)' },
    { id: 'nova-2', label: 'nova-2 — Fast, proven general streaming' },
    { id: 'nova-2-meeting', label: 'nova-2-meeting — Tuned for meetings & calls' },
    { id: 'nova-2-conversationalai', label: 'nova-2-conversationalai — Tuned for live voice agents' },
  ],
  'groq-whisper': [
    { id: 'whisper-large-v3-turbo', label: 'whisper-large-v3-turbo — Fastest (Recommended)' },
    { id: 'whisper-large-v3', label: 'whisper-large-v3 — Highest accuracy' },
    { id: 'distil-whisper-large-v3-en', label: 'distil-whisper-large-v3-en — Ultra-fast English' },
  ],
  'openai-whisper': [
    { id: 'gpt-4o-mini-transcribe', label: 'gpt-4o-mini-transcribe — Fast & accurate (Recommended)' },
    { id: 'gpt-4o-transcribe', label: 'gpt-4o-transcribe — Highest accuracy' },
    { id: 'whisper-1', label: 'whisper-1 — Classic Whisper' },
  ],
  'gemini-audio': [
    { id: 'gemini-flash-latest', label: 'gemini-flash-latest — Fast multimodal (Recommended)' },
    { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash — Balanced accuracy' },
    { id: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite — Ultra-fast & lightweight' },
  ],
  'local-whisper': LOCAL_WHISPER_MODELS,
};

export function AudioTab({
  settings,
  secrets,
  onUpdateSettings,
  onSecretsChanged,
}: AudioTabProps): React.JSX.Element {
  const bridge = getBridge();
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [browserVoices, setBrowserVoices] = useState<string[]>([]);
  const [testingTts, setTestingTts] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchedSttModels, setFetchedSttModels] = useState<Partial<Record<STTProviderId, string[]>>>(
    {}
  );

  useEffect(() => {
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => {
        setMics(devices.filter((d) => d.kind === 'audioinput'));
        setSpeakers(devices.filter((d) => d.kind === 'audiooutput'));
      })
      .catch(() => {});

    const loadVoices = (): void => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const list = window.speechSynthesis
          .getVoices()
          .map((v) => v.name)
          .filter(Boolean);
        setBrowserVoices(Array.from(new Set(list)));
      }
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
    return () => {
      ttsPlayer.stop();
    };
  }, []);

  const stt = settings.stt;
  const tts = settings.tts;
  const activeOption = STT_OPTIONS.find((o) => o.id === stt.provider) ?? STT_OPTIONS[0];

  const updateStt = async (patch: Partial<typeof stt>): Promise<void> => {
    await onUpdateSettings({ stt: { ...stt, ...patch } });
  };

  const updateTts = async (patch: Partial<typeof tts>): Promise<void> => {
    await onUpdateSettings({ tts: { ...tts, ...patch } });
  };

  const getVoiceDisplayName = (provider: TTSProviderId, voiceId: string): string => {
    if (provider === 'browser') {
      if (!voiceId || voiceId === 'default') return 'your Windows default voice';
      // e.g. "Microsoft Zira - English (United States)" -> "Zira"
      const match = voiceId.match(/Microsoft\s+([A-Za-z]+)/i);
      return match ? match[1] : voiceId.split(/[-–(]/)[0].trim();
    }
    const found = TTS_VOICES[provider]?.find((v) => v.id === voiceId);
    if (found) {
      return found.label.split(/\s+[—–-]\s+/)[0].trim();
    }
    return voiceId;
  };

  const canPreviewProvider = (provider: TTSProviderId): boolean => {
    if (provider === 'openai-tts') return secrets.openai;
    if (provider === 'gemini-tts') return secrets.gemini;
    if (provider === 'deepgram-tts') return secrets.deepgram;
    return true;
  };

  const buildVoicePreviewLine = (name: string): string =>
    `Hi, I'm ${name}. Ready to help whenever you are.`;

  const previewVoice = (targetTts: typeof tts): void => {
    setTtsError(null);
    const name = getVoiceDisplayName(targetTts.provider, targetTts.voice);
    void ttsPlayer.speak(
      buildVoicePreviewLine(name),
      targetTts,
      {
        onStart: () => setTestingTts(true),
        onEnd: () => setTestingTts(false),
        onError: (msg) => {
          setTtsError(msg);
          setTestingTts(false);
        },
      }
    );
  };

  const handleSelectVoice = (voice: string): void => {
    const nextTts = { ...tts, voice };
    void updateTts({ voice });
    if (canPreviewProvider(nextTts.provider)) {
      previewVoice(nextTts);
    }
  };

  const handleTestVoice = (): void => {
    if (testingTts) {
      ttsPlayer.stop();
      setTestingTts(false);
      return;
    }
    previewVoice(tts);
  };

  const handleSaveSttKey = async (): Promise<void> => {
    if (!activeOption.secretKey || !keyDraft.trim()) return;
    const next = await bridge.setSecret(activeOption.secretKey, keyDraft.trim());
    onSecretsChanged(next);
    setKeyDraft('');
    setEditingKey(false);
    setSavedNotice('Encrypted and saved.');
    window.setTimeout(() => setSavedNotice(null), 2000);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--ink)]">Audio &amp; Live Transcription</h2>
        <p className="mt-0.5 text-xs text-[var(--ink-2)]">
          Listens to both meeting audio (<strong className="text-[var(--accent-ink)]">THEM</strong>) and your microphone (<strong className="text-[var(--green)]">ME</strong>) at the same time — no extra setup needed.
        </p>
      </div>

      {/* STT Engine Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        {STT_OPTIONS.map((opt) => {
          const active = stt.provider === opt.id;
          const hasKey = opt.secretKey ? secrets[opt.secretKey] : false;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setKeyDraft('');
                setEditingKey(false);
                setFetchError(null);
                const nextModel =
                  opt.id === 'gemini-audio'
                    ? settings.providers.gemini.model || opt.defaultModel
                    : opt.defaultModel;
                void updateStt({
                  provider: opt.id,
                  model: nextModel,
                });
              }}
              className={`flex cursor-pointer flex-col gap-1.5 rounded-2xl p-3.5 text-left transition ${
                active
                  ? 'bg-[var(--accent-tint)] ring-1 ring-[var(--accent)]'
                  : 'bg-[var(--surface)] ring-1 ring-[var(--line)] hover:bg-[var(--hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--ink)]">{opt.title}</span>
                {opt.sharedProviderLabel && hasKey ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{ background: 'var(--green-tint)', color: 'var(--green)' }}
                  >
                    <CheckCircle2 className="h-2.5 w-2.5" />
                    Key Ready
                  </span>
                ) : (
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-[var(--accent-ink)]">
                    {opt.badge}
                  </span>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--ink-2)]">{opt.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Engine-specific Key or Local URL */}
      <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
        {activeOption.sharedProviderLabel &&
          activeOption.secretKey &&
          secrets[activeOption.secretKey] && (
            <div
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-[11.5px]"
              style={{ background: 'var(--green-tint)', color: 'var(--green)' }}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                Your saved <strong>{activeOption.sharedProviderLabel}</strong> API key from{' '}
                <strong>API Keys</strong> is already connected and will be used automatically — no extra key needed.
              </span>
            </div>
          )}

        {activeOption.secretKey && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-2)]">
                <Radio className="h-3.5 w-3.5 text-[var(--accent)]" />
                {activeOption.title} API Key
              </label>
              {secrets[activeOption.secretKey] && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--green)]">
                  <Lock className="h-3 w-3" />
                  Encrypted & saved
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={
                  secrets[activeOption.secretKey] && !editingKey
                    ? '••••••••••••••••••••••••'
                    : keyDraft
                }
                onFocus={() => {
                  if (secrets[activeOption.secretKey!] && !editingKey) {
                    setEditingKey(true);
                    setKeyDraft('');
                  }
                }}
                onBlur={() => {
                  if (secrets[activeOption.secretKey!] && !keyDraft.trim()) {
                    setEditingKey(false);
                  }
                }}
                onChange={(e) => {
                  if (!editingKey) setEditingKey(true);
                  setKeyDraft(e.target.value);
                }}
                placeholder="Paste API key…"
                className="flex-1 rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                disabled={!keyDraft.trim()}
                onClick={() => void handleSaveSttKey()}
                className="rounded-xl bg-white/10 px-4 py-2 text-xs font-medium text-[var(--ink)] hover:bg-white/20 disabled:opacity-40"
              >
                Save Key
              </button>
            </div>
            {savedNotice && <p className="text-[11px] text-[var(--green)]">{savedNotice}</p>}
          </div>
        )}

        {stt.provider === 'local-whisper' && (
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-2)]">
              <Server className="h-3.5 w-3.5 text-[var(--accent)]" />
              Local Transcription Server URL
            </label>
            <input
              type="text"
              value={stt.localUrl}
              onChange={(e) => void updateStt({ localUrl: e.target.value })}
              placeholder="http://localhost:8000/v1/audio/transcriptions"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-sky-400/50 focus:outline-none"
            />
            <div className="space-y-2 rounded-xl border border-[var(--line-soft)] bg-[var(--canvas)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
              <p className="font-medium text-[var(--ink)]">How to start Local Offline Whisper (port 8000)</p>
              <div>
                <p>
                  <strong className="text-[var(--ink)]">1. Standalone app (Docker):</strong> run:
                </p>
                <CopyableCommand command="docker run --rm -p 8000:8000 fedirz/faster-whisper-server:latest-cpu" />
              </div>
              <div>
                <p>
                  <strong className="text-[var(--ink)]">2. From source (Python):</strong> install once, then start:
                </p>
                <CopyableCommand command="pip install faster-whisper fastapi uvicorn python-multipart" />
                <CopyableCommand command="npm run whisper:local" />
              </div>
              <p className="text-[10.5px] text-[var(--ink-3)]">
                Want zero local setup? Switch to <strong>Groq Whisper (Free Tier)</strong>,{' '}
                <strong>OpenAI Whisper</strong>, or <strong>Google Gemini Audio</strong> above.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-[var(--ink-2)]">Transcription Model</label>
              {(!activeOption.secretKey || secrets[activeOption.secretKey]) && (
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => {
                    setFetchingModels(true);
                    setFetchError(null);
                    void bridge
                      .fetchSttModels(stt.provider)
                      .then((res) => {
                        if (res.ok && res.models.length > 0) {
                          setFetchedSttModels((prev) => ({
                            ...prev,
                            [stt.provider]: res.models,
                          }));
                        } else if (!res.ok) {
                          setFetchError(res.error || 'Could not fetch transcription models.');
                        } else {
                          setFetchError('No models returned by provider.');
                        }
                      })
                      .finally(() => setFetchingModels(false));
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-0.5 text-[10.5px] font-medium transition hover:opacity-90 disabled:opacity-50"
                  style={{ background: 'var(--accent-tint)', color: 'var(--accent-ink)' }}
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                  <span>{fetchingModels ? 'Fetching…' : 'Fetch Models'}</span>
                </button>
              )}
            </div>
            {(() => {
              const presets = STT_MODEL_PRESETS[stt.provider] ?? [];
              const liveFetched =
                fetchedSttModels[stt.provider] ??
                (stt.provider === 'gemini-audio'
                  ? settings.providers.gemini.cachedModels ?? []
                  : []);
              const presetIds = new Set(presets.map((p) => p.id));
              const mergedOptions: Array<{ id: string; label: string }> = [
                ...presets,
                ...liveFetched
                  .filter((id) => !presetIds.has(id))
                  .map((id) => ({ id, label: id })),
              ];
              const hasCurrent = mergedOptions.some((m) => m.id === stt.model);
              return (
                <div className="space-y-1.5">
                  <select
                    value={hasCurrent ? stt.model : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        void updateStt({ model: e.target.value });
                      }
                    }}
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {!hasCurrent && <option value="__custom__">{stt.model} (current)</option>}
                    {mergedOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  {stt.provider === 'local-whisper' && (
                    <p className="text-[10.5px] leading-snug text-[var(--ink-3)]">
                      <strong className="text-[var(--ink-2)]">CPU:</strong> use{' '}
                      <code className="font-mono">base.en</code> (recommended) or{' '}
                      <code className="font-mono">tiny.en</code>.{' '}
                      <strong className="text-[var(--ink-2)]">NVIDIA GPU:</strong> use{' '}
                      <code className="font-mono">small</code>, <code className="font-mono">medium</code>, or{' '}
                      <code className="font-mono">large-v3</code> with <code className="font-mono">:latest-cuda</code>.
                    </p>
                  )}
                </div>
              );
            })()}
            {fetchError && (
              <p className="text-[10.5px]" style={{ color: 'var(--red)' }}>
                {fetchError}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--ink-2)]">Language Code</label>
            <input
              type="text"
              value={stt.language}
              onChange={(e) => void updateStt({ language: e.target.value })}
              placeholder="en or auto"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-sky-400/50 focus:outline-none"
            />
          </div>
        </div>

        {/* Audio Sources */}
        <div className="grid grid-cols-2 gap-3 border-t border-[var(--line-soft)] pt-3">
          <label className="flex cursor-pointer items-center justify-between rounded-xl bg-[var(--inset)] px-3 py-2.5 ring-1 ring-[var(--line-soft)]">
            <span className="flex items-center gap-2 text-xs text-[var(--ink)]">
              <Volume2 className="h-4 w-4 text-[var(--accent)]" />
              Meeting / Computer Audio (THEM)
              <InfoTooltip
                align="left"
                text="Listens to what other people say in Zoom, Teams, Meet, or videos directly from your computer — no extra audio drivers needed."
              />
            </span>
            <input
              type="checkbox"
              checked={stt.captureSystemAudio}
              onChange={(e) => void updateStt({ captureSystemAudio: e.target.checked })}
              className="accent-sky-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl bg-[var(--inset)] px-3 py-2.5 ring-1 ring-[var(--line-soft)]">
            <span className="flex items-center gap-2 text-xs text-[var(--ink)]">
              <Mic className="h-4 w-4 text-[var(--green)]" />
              Microphone Input (YOU)
              <InfoTooltip
                align="right"
                text="Captures your own voice separately and labels it YOU so the AI knows who asked the question vs. what you already answered."
              />
            </span>
            <input
              type="checkbox"
              checked={stt.captureMicrophone}
              onChange={(e) => void updateStt({ captureMicrophone: e.target.checked })}
              className="accent-emerald-400"
            />
          </label>
        </div>

        {/* Hands-Free Auto-Answer Toggle */}
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3.5 py-2.5 transition hover:border-[var(--line-strong)]">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--ink)]">
              Auto-Answer Detected Questions (Hands-Free)
            </div>
            <div className="text-[11px] text-[var(--ink-2)]">
              Automatically generates a suggested reply whenever the other speaker asks a real interview or meeting question during live listening (12s cooldown, ignores small talk).
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(stt.autoAnswerQuestions)}
            onChange={(e) => void updateStt({ autoAnswerQuestions: e.target.checked })}
            className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
          />
        </label>

        {/* Microphone Selector & VAD Controls */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--ink-2)]">Microphone Device</label>
            <select
              value={stt.micDeviceId}
              onChange={(e) => void updateStt({ micDeviceId: e.target.value })}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)] focus:border-sky-400/50 focus:outline-none"
            >
              <option value="default">System Default Microphone</option>
              {mics.map((m) => (
                <option key={m.deviceId} value={m.deviceId}>
                  {m.label || `Microphone (${m.deviceId.slice(0, 8)})`}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-[var(--ink-2)]">
                Speech Pause Delay
                <InfoTooltip
                  align="right"
                  text="How long to wait after someone stops talking before finishing a sentence and transcribing it (used for Whisper modes)."
                />
              </span>
              <span className="font-mono text-[var(--ink-2)]">{stt.vadSilenceMs} ms</span>
            </div>
            <input
              type="range"
              min={500}
              max={2500}
              step={100}
              value={stt.vadSilenceMs}
              onChange={(e) => void updateStt({ vadSilenceMs: Number(e.target.value) })}
              className="w-full accent-sky-400"
            />
          </div>
        </div>
      </div>

      {/* Autonomous Voice Output (TTS) */}
      <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
              <Volume2 className="h-4 w-4 text-[var(--accent)]" />
              Autonomous Voice Output (TTS)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ink-2)]">
              Read auto-answered replies aloud using lifelike neural voices. Automatically mutes listening while speaking so StealthIt never loops on its own voice.
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestVoice}
            className="bui-btn inline-flex shrink-0 cursor-pointer items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--ink)] transition hover:bg-[var(--hover)]"
          >
            {testingTts ? (
              <>
                <Square className="h-3 w-3 fill-current text-[var(--red)]" />
                <span>Stop</span>
              </>
            ) : (
              <>
                <Volume2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Test Voice</span>
              </>
            )}
          </button>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3.5 py-2.5 transition hover:border-[var(--line-strong)]">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--ink)]">
              Enable Autonomous Voice Mode (Auto-Speak Answers)
            </div>
            <div className="text-[11px] text-[var(--ink-2)]">
              When Listening + Auto-Answer are active, StealthIt responds in natural spoken sentences and reads each answer aloud automatically.
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(tts.enabled)}
            onChange={(e) => {
              const checked = e.target.checked;
              void onUpdateSettings({
                tts: { ...tts, enabled: checked },
                ...(checked ? { stt: { ...stt, autoAnswerQuestions: true } } : {}),
              });
            }}
            className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3.5 py-2.5 transition hover:border-[var(--line-strong)]">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--ink)]">
              Allow Interruptions (Barge-In)
            </div>
            <div className="text-[11px] text-[var(--ink-2)]">
              Stop speaking immediately if the other person starts talking over an answer (ignores brief &ldquo;okay / yeah / uh-huh&rdquo; acknowledgments and filters StealthIt&apos;s own voice echo).
            </div>
          </div>
          <input
            type="checkbox"
            checked={tts.bargeIn !== false}
            onChange={(e) => void updateTts({ bargeIn: e.target.checked })}
            className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
          />
        </label>

        {/* TTS Provider Selector */}
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              {
                id: 'openai-tts' as TTSProviderId,
                title: 'OpenAI TTS',
                badge: secrets.openai ? 'Key Ready' : 'Uses OpenAI Key',
                ready: secrets.openai,
                desc: '11 neural voices + custom tone instructions (gpt-4o-mini-tts).',
                defaultVoice: 'nova',
                defaultModel: 'gpt-4o-mini-tts',
              },
              {
                id: 'gemini-tts' as TTSProviderId,
                title: 'Google Gemini TTS',
                badge: secrets.gemini ? 'Key Ready' : 'Uses Gemini Key',
                ready: secrets.gemini,
                desc: 'Expressive neural voices powered by your Gemini API key.',
                defaultVoice: 'Kore',
                defaultModel: 'gemini-2.5-flash-preview-tts',
              },
              {
                id: 'deepgram-tts' as TTSProviderId,
                title: 'Deepgram Aura-2',
                badge: secrets.deepgram ? 'Key Ready' : 'Uses Deepgram Key',
                ready: secrets.deepgram,
                desc: 'Ultra-low-latency (~200ms) conversational voices using your Deepgram key.',
                defaultVoice: 'aura-2-thalia-en',
                defaultModel: 'aura-2',
              },
              {
                id: 'browser' as TTSProviderId,
                title: 'Windows Built-In',
                badge: 'Free · Offline',
                ready: true,
                desc: 'Instant zero-cost speech using built-in Windows voices.',
                defaultVoice: 'default',
                defaultModel: 'system',
              },
              {
                id: 'local-tts' as TTSProviderId,
                title: 'Local Offline TTS',
                badge: '100% Offline',
                ready: true,
                desc: 'OpenAI-compatible local server (e.g. Kokoro-FastAPI on port 8880).',
                defaultVoice: 'af_heart',
                defaultModel: 'kokoro',
              },
            ]
          ).map((opt) => {
            const active = tts.provider === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  void updateTts({
                    provider: opt.id,
                    voice: opt.defaultVoice,
                    model: opt.defaultModel,
                  })
                }
                className={`flex cursor-pointer flex-col items-start gap-1 rounded-xl p-3 text-left transition ${
                  active
                    ? 'bg-[var(--accent-tint)] ring-1 ring-[var(--accent)]'
                    : 'bg-[var(--inset)] ring-1 ring-[var(--line)] hover:bg-[var(--hover)]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-[var(--ink)]">{opt.title}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={
                      opt.ready
                        ? { background: 'var(--green-tint)', color: 'var(--green)' }
                        : { background: 'var(--field)', color: 'var(--ink-2)' }
                    }
                  >
                    {opt.badge}
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-[var(--ink-2)]">{opt.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Voice Persona & Output Device */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-[var(--ink-2)]">Voice Persona</label>
              <span className="text-[10px] text-[var(--ink-3)]">Auto-previews on select</span>
            </div>
            {tts.provider === 'browser' ? (
              <select
                value={tts.voice}
                onChange={(e) => handleSelectVoice(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="default">Windows Default Voice</option>
                {browserVoices.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={tts.voice}
                onChange={(e) => handleSelectVoice(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
              >
                {TTS_VOICES[tts.provider].map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-2)]">
              Audio Output Device
              <InfoTooltip
                align="right"
                text="Choose which headphones, speaker, or virtual audio cable plays StealthIt's voice (applies to OpenAI, Gemini & Local TTS)."
              />
            </label>
            <select
              value={tts.outputDeviceId}
              onChange={(e) => void updateTts({ outputDeviceId: e.target.value })}
              disabled={tts.provider === 'browser'}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
            >
              <option value="default">System Default Output</option>
              {speakers.map((s) => (
                <option key={s.deviceId} value={s.deviceId}>
                  {s.label || `Output (${s.deviceId.slice(0, 8)})`}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Local TTS URL & Setup Guide (when local-tts selected) */}
        {tts.provider === 'local-tts' && (
          <div className="space-y-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--ink-2)]">Local TTS Endpoint URL</label>
              <input
                type="text"
                value={tts.localUrl}
                onChange={(e) => void updateTts({ localUrl: e.target.value })}
                placeholder="http://localhost:8880/v1/audio/speech"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div className="space-y-2 rounded-xl border border-[var(--line-soft)] bg-[var(--canvas)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
              <p className="font-medium text-[var(--ink)]">
                How to start Local Offline TTS — Kokoro-FastAPI (port 8880)
              </p>
              <div>
                <p>
                  <strong className="text-[var(--ink)]">1. CPU (Docker — works on any PC):</strong>
                </p>
                <CopyableCommand command="docker run --rm -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest" />
              </div>
              <div>
                <p>
                  <strong className="text-[var(--ink)]">2. NVIDIA GPU (Docker — fastest):</strong>
                </p>
                <CopyableCommand command="docker run --rm --gpus all -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-gpu:latest" />
              </div>
              <p className="text-[10.5px] text-[var(--ink-3)]">
                Want zero local setup? Use <strong>Windows Built-In</strong> (instant &amp; free offline) or{' '}
                <strong>OpenAI / Gemini TTS</strong> above with your existing API keys.
              </p>
            </div>
          </div>
        )}

        {/* Voice Style Instructions */}
        {(tts.provider === 'openai-tts' || tts.provider === 'gemini-tts') && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--ink-2)]">
              Voice Tone / Persona Style (Optional)
            </label>
            <input
              type="text"
              value={tts.voiceInstructions ?? ''}
              onChange={(e) => void updateTts({ voiceInstructions: e.target.value })}
              placeholder="e.g. Speak calmly and naturally like a confident engineer"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--inset)] px-3 py-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        )}

        {/* Speaking Speed & Voice Volume / Boost */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--ink-2)]">Speaking Speed</span>
              <span className="font-mono text-[var(--ink-2)]">{(tts.speed ?? 1).toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.75}
              max={1.4}
              step={0.05}
              value={tts.speed ?? 1.0}
              onChange={(e) => void updateTts({ speed: Number(e.target.value) })}
              className="w-full accent-sky-400"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1 font-medium text-[var(--ink-2)]">
                Voice Volume / Boost
                <InfoTooltip
                  align="right"
                  text="Boosts neural TTS loudness up to 200% with a soft limiter so voices match system audio without distortion."
                />
              </span>
              <span className="font-mono text-[var(--ink-2)]">
                {Math.round((tts.volume ?? 1.35) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.05}
              value={tts.volume ?? 1.35}
              onChange={(e) => void updateTts({ volume: Number(e.target.value) })}
              className="w-full accent-sky-400"
            />
          </div>
        </div>

        {ttsError && (
          <p className="text-[11px]" style={{ color: 'var(--red)' }}>
            {ttsError}
          </p>
        )}
      </div>
    </div>
  );
}
