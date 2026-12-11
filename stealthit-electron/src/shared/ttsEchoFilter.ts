import { detectDirectQuestion } from './questionDetector';

export type TtsEchoClass = 'echo' | 'backchannel' | 'barge-in';

const BACKCHANNEL_PATTERNS: RegExp[] = [
  /^(?:(?:yeah|yep|yup|yes|no|nope|okay|ok|alright|all right|right|sure|got it|gotcha|i see|makes sense|uh[- ]?huh|mm[- ]?hmm|mhm|hmm|hm|ah|oh|nice|great|cool|awesome|interesting|thanks|thank you|go ahead|go on)[.!?,]*\s*)+$/i,
];

/** Common English function words that appear in almost every answer and must NOT count as echo overlap. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its', 'may', 'new', 'now',
  'old', 'see', 'two', 'way', 'who', 'did', 'let', 'put', 'say', 'she', 'too', 'use', 'why',
  'what', 'when', 'where', 'which', 'would', 'could', 'should', 'will', 'with', 'have', 'this',
  'that', 'from', 'they', 'them', 'been', 'were', 'being', 'here', 'there', 'their', 'about',
  'into', 'more', 'some', 'such', 'than', 'then', 'very', 'just', 'like', 'also', 'well',
  'really', 'think', 'know', 'want', 'make', 'good', 'great', 'okay', 'yeah', 'sure', 'work',
  'tell', 'give', 'take', 'come', 'look', 'back', 'over', 'much', 'most', 'only', 'even',
]);

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Classifies incoming `them` transcript text while StealthIt's TTS is speaking
 * (or within its post-speech echo decay window):
 * - `'echo'`        — matches StealthIt's own spoken output (drop silently)
 * - `'backchannel'` — brief acknowledgment like "okay", "yeah", "uh-huh" (don't interrupt)
 * - `'barge-in'`    — novel external speech from the other person (stop TTS & capture!)
 */
export function classifyDuringTts(incomingText: string, spokenText: string): TtsEchoClass {
  const cleaned = incomingText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'backchannel';

  if (BACKCHANNEL_PATTERNS.some((re) => re.test(cleaned))) {
    return 'backchannel';
  }

  const incomingWords = normalizeWords(cleaned);
  if (incomingWords.length === 0) return 'backchannel';

  const spokenClean = normalizeWords(spokenText).join(' ');
  const incomingClean = incomingWords.join(' ');

  if (spokenClean) {
    // Direct substring match (e.g. partial Deepgram interim/final of StealthIt's own words)
    if (incomingClean.length >= 6 && spokenClean.includes(incomingClean)) {
      return 'echo';
    }

    // If the incoming text is a direct interview/meeting question that is NOT a literal
    // substring of StealthIt's spoken answer, treat it as a real barge-in immediately!
    if (detectDirectQuestion(cleaned)) {
      return 'barge-in';
    }

    // Content bigram match (ignoring stopwords so common pairs like "do you" never false-match)
    for (let i = 0; i < incomingWords.length - 1; i++) {
      const a = incomingWords[i];
      const b = incomingWords[i + 1];
      if (
        a.length >= 3 &&
        b.length >= 3 &&
        !STOPWORDS.has(a) &&
        !STOPWORDS.has(b) &&
        spokenClean.includes(`${a} ${b}`)
      ) {
        return 'echo';
      }
    }

    const spokenContentSet = new Set(
      normalizeWords(spokenText).filter((w) => w.length >= 4 && !STOPWORDS.has(w))
    );
    const incomingContent = incomingWords.filter((w) => w.length >= 4 && !STOPWORDS.has(w));

    if (incomingContent.length > 0) {
      let matched = 0;
      for (const w of incomingContent) {
        if (spokenContentSet.has(w)) {
          matched++;
        } else if (w.length >= 5) {
          for (const sw of spokenContentSet) {
            if (sw.length >= 5 && (sw.startsWith(w) || w.startsWith(sw))) {
              matched++;
              break;
            }
          }
        }
      }
      if (matched / incomingContent.length >= 0.4) {
        return 'echo';
      }
    }

    // On a shared loopback device, short 1-3 word non-question fragments are usually self-echo
    if (incomingWords.length < 4) {
      return 'echo';
    }
  }

  // Require at least 2 real words before interrupting TTS (prevents single-word noise bursts)
  if (incomingWords.length < 2) {
    return 'backchannel';
  }

  return 'barge-in';
}
