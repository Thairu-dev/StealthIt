import type { SynthesizeSpeechRequest, SynthesizeSpeechResult } from '@shared/types';
import { appFetch, formatNetworkError } from './http';
import type { LocalStore } from './storage';

/** Wraps raw 16-bit signed mono PCM (e.g. Gemini 24kHz TTS output) into a standard WAV buffer. */
function pcm16ToWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}

export const PCM_STREAM_SAMPLE_RATE = 24000;

/** Providers that can stream raw 24kHz PCM16 audio progressively as it is generated. */
export function supportsPcmStreaming(provider: string): boolean {
  return provider === 'deepgram-tts' || provider === 'openai-tts';
}

/**
 * Streams raw 24kHz mono PCM16 audio chunks as the provider generates them, so
 * playback can start at time-to-first-byte (~0.3-0.8s) instead of waiting for
 * the entire clip to finish downloading (previously 3-7s per sentence).
 */
export async function streamSpeechPcm(
  store: LocalStore,
  req: SynthesizeSpeechRequest,
  onChunk: (chunk: Uint8Array) => void,
  signal: AbortSignal
): Promise<{ error?: string; ttfbMs?: number }> {
  const text = req.text.trim();
  if (!text) return { error: 'No text to speak.' };
  const settings = store.getSettings();
  const tts = settings.tts;
  const provider = req.providerOverride ?? tts.provider;
  const voice = req.voiceOverride ?? tts.voice;
  const speed = Math.max(0.5, Math.min(2.0, req.speedOverride ?? tts.speed ?? 1.0));

  let url: string;
  let init: RequestInit;
  if (provider === 'deepgram-tts') {
    const apiKey = store.getSecret('deepgram');
    if (!apiKey) {
      return { error: 'Deepgram API key missing. Add it in Dashboard -> Audio & Voice -> Deepgram.' };
    }
    const voiceModel = voice && voice.startsWith('aura-') ? voice : 'aura-2-thalia-en';
    url = `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voiceModel)}&encoding=mp3`;
    init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Token ${apiKey}` },
      body: JSON.stringify({ text }),
    };
  } else if (provider === 'openai-tts') {
    const apiKey = store.getSecret('openai');
    if (!apiKey) {
      return { error: 'OpenAI API key missing. Add it in Dashboard -> AI Providers -> OpenAI.' };
    }
    const baseUrl = (settings.providers.openai.baseUrl || 'https://api.openai.com/v1').replace(
      /\/+$/,
      ''
    );
    const model = tts.model || 'gpt-4o-mini-tts';
    const body: Record<string, unknown> = {
      model,
      input: text,
      voice: voice || 'nova',
      response_format: 'mp3',
      speed,
    };
    if (model.includes('gpt-4o-mini-tts') && tts.voiceInstructions?.trim()) {
      body.instructions = tts.voiceInstructions.trim();
    }
    url = `${baseUrl}/audio/speech`;
    init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    };
  } else {
    return { error: `Streaming not supported for ${provider}` };
  }

  const t0 = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    let receivedAny = false;
    try {
      const res = await appFetch(url, { ...init, signal });
      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => res.statusText);
        if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        return { error: `${provider} stream (${res.status}): ${errText.slice(0, 220)}` };
      }
      const reader = res.body.getReader();
      let ttfbMs: number | undefined;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (ttfbMs === undefined) ttfbMs = Date.now() - t0;
        receivedAny = true;
        onChunk(value);
      }
      return { ttfbMs };
    } catch (err) {
      if (signal.aborted) return {};
      const msg = formatNetworkError(err, `${provider} stream failed.`);
      // Only retry if nothing was played yet, otherwise audio would repeat
      if (attempt === 0 && !receivedAny && /HTTP2|ECONNRESET|socket|fetch failed|ERR_/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      return { error: msg };
    }
  }
  return { error: `${provider} stream failed.` };
}

export async function synthesizeSpeech(
  store: LocalStore,
  req: SynthesizeSpeechRequest
): Promise<SynthesizeSpeechResult> {
  const text = req.text.trim();
  if (!text) return { error: 'No text to speak.' };

  const settings = store.getSettings();
  const tts = settings.tts;
  const provider = req.providerOverride ?? tts.provider;
  const voice = req.voiceOverride ?? tts.voice;
  const speed = Math.max(0.5, Math.min(2.0, req.speedOverride ?? tts.speed ?? 1.0));

  if (provider === 'openai-tts') {
    const apiKey = store.getSecret('openai');
    if (!apiKey) {
      return {
        error: 'OpenAI API key missing. Add it in Dashboard -> AI Providers -> OpenAI.',
      };
    }
    const baseUrl = (settings.providers.openai.baseUrl || 'https://api.openai.com/v1').replace(
      /\/+$/,
      ''
    );
    const model = tts.model || 'gpt-4o-mini-tts';
    try {
      const body: Record<string, unknown> = {
        model,
        input: text,
        voice: voice || 'nova',
        response_format: 'mp3',
        speed,
      };
      if (model.includes('gpt-4o-mini-tts') && tts.voiceInstructions?.trim()) {
        body.instructions = tts.voiceInstructions.trim();
      }
      const res = await appFetch(`${baseUrl}/audio/speech`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        return { error: `OpenAI TTS (${res.status}): ${errText.slice(0, 220)}` };
      }
      const arr = Buffer.from(await res.arrayBuffer());
      return { audioBase64: arr.toString('base64'), mimeType: 'audio/mpeg' };
    } catch (err) {
      return { error: formatNetworkError(err, 'OpenAI TTS request failed.') };
    }
  }

  if (provider === 'gemini-tts') {
    const apiKey = store.getSecret('gemini');
    if (!apiKey) {
      return {
        error: 'Google Gemini API key missing. Add it in Dashboard -> AI Providers -> Google Gemini.',
      };
    }
    const baseUrl = (
      settings.providers.gemini.baseUrl || 'https://generativelanguage.googleapis.com'
    ).replace(/\/+$/, '');
    const model = tts.model?.includes('tts') ? tts.model : 'gemini-2.5-flash-preview-tts';
    const promptText = tts.voiceInstructions?.trim()
      ? `${tts.voiceInstructions.trim()}\n\nRead aloud:\n${text}`
      : text;

    try {
      const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await appFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voice || 'Kore',
                },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        return { error: `Gemini TTS (${res.status}): ${errText.slice(0, 220)}` };
      }
      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      };
      const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
        ?.inlineData;
      if (!inline?.data) {
        return { error: 'Gemini TTS returned no audio data.' };
      }
      const rawMime = (inline.mimeType || 'audio/L16;rate=24000').toLowerCase();
      if (rawMime.includes('l16') || rawMime.includes('pcm')) {
        const rateMatch = /rate=(\d+)/.exec(rawMime);
        const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
        const pcm = Buffer.from(inline.data, 'base64');
        const wav = pcm16ToWav(pcm, sampleRate, 1);
        return { audioBase64: wav.toString('base64'), mimeType: 'audio/wav' };
      }
      return { audioBase64: inline.data, mimeType: inline.mimeType || 'audio/wav' };
    } catch (err) {
      return { error: formatNetworkError(err, 'Gemini TTS request failed.') };
    }
  }

  if (provider === 'deepgram-tts') {
    const apiKey = store.getSecret('deepgram');
    if (!apiKey) {
      return {
        error: 'Deepgram API key missing. Add it in Dashboard -> Audio & Voice -> Deepgram Nova-2.',
      };
    }
    const voiceModel = voice && voice.startsWith('aura-') ? voice : 'aura-2-thalia-en';
    const url = `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voiceModel)}&encoding=mp3`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await appFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Token ${apiKey}`,
          },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(25000),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => res.statusText);
          if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
          return { error: `Deepgram Aura TTS (${res.status}): ${errText.slice(0, 220)}` };
        }
        const arr = Buffer.from(await res.arrayBuffer());
        return { audioBase64: arr.toString('base64'), mimeType: 'audio/mpeg' };
      } catch (err) {
        const msg = formatNetworkError(err, 'Deepgram Aura TTS request failed.');
        if (attempt === 0 && /HTTP2|ECONNRESET|socket|fetch failed|ERR_/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        return { error: msg };
      }
    }
    return { error: 'Deepgram Aura TTS request failed.' };
  }

  if (provider === 'local-tts') {
    const endpoint = (tts.localUrl || 'http://localhost:8880/v1/audio/speech').trim();
    try {
      const res = await appFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: tts.model || 'kokoro',
          input: text,
          voice: voice || 'af_heart',
          response_format: 'mp3',
          speed,
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        return { error: `Local TTS (${res.status}): ${errText.slice(0, 220)}` };
      }
      const arr = Buffer.from(await res.arrayBuffer());
      const contentType = res.headers.get('content-type') || 'audio/mpeg';
      return { audioBase64: arr.toString('base64'), mimeType: contentType.split(';')[0] };
    } catch (err) {
      return {
        error: `Local TTS server not reachable at ${endpoint}. Start a local OpenAI-compatible TTS server (e.g. Kokoro-FastAPI on port 8880) or switch to OpenAI/Gemini/Windows Built-in TTS. (${formatNetworkError(err)})`,
      };
    }
  }

  return { error: `Unsupported main-process TTS provider: ${provider}` };
}
