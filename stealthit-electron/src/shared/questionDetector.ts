const TRIVIAL_QUESTION_PATTERNS: RegExp[] = [
  /^(right|okay|ok|yeah|yes|no|huh|what|sorry|pardon|really|seriously|sure)\??$/i,
  /^(you know|know what i mean|does that make sense|make sense|sound good|sounds good|all good|got it|see what i mean|is that clear|am i right)\??$/i,
  /^(can you hear me|can everyone hear me|are you there|are you able to see my screen|can you see my screen|is my screen visible|how are you|how are you doing|how's it going|how have you been)\??$/i,
];

const INTERVIEW_PROMPT_STARTERS: RegExp[] = [
  /^(tell me about|walk me through|talk me through|describe a time|give me an example|share an example)/i,
  /^(can you (explain|describe|tell|walk|share|give|compare|clarify|elaborate))/i,
  /^(could you (explain|describe|tell|walk|share|give|compare|clarify|elaborate))/i,
  /^(how (would|do|did|have|can|could) you)\b/i,
  /^(why (do|did|would|are|is|should) (you|we|this|that|it))\b/i,
  /^(what (would|do|did|are|is|were|was) (you|your|the|some|a))\b/i,
  /^(where do you see yourself|when have you|which (approach|architecture|tool|technology|option))\b/i,
  /^(have you ever|do you have experience|what's your (approach|experience|opinion|view|take))\b/i,
];

/**
 * Inspects a finalized transcript turn from the other speaker (`them`) and
 * returns the detected question/prompt string if it warrants an automatic AI
 * answer, or `null` for casual chatter, statements, or trivial mic checks.
 */
export function detectDirectQuestion(rawText: string): string | null {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 18) return null;

  // Inspect the last 2 sentences so merged turns like
  // "That's great. Can you tell me about a challenge you faced?" still match.
  const sentences = cleaned
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const candidates = sentences.slice(-2).reverse();

  for (const candidate of candidates) {
    const words = candidate.split(/\s+/).filter(Boolean);
    if (words.length < 4 || candidate.length < 18) continue;

    const stripped = candidate.replace(/^[,\s-]+/, '').trim();
    if (TRIVIAL_QUESTION_PATTERNS.some((re) => re.test(stripped))) {
      continue;
    }

    // Explicit question mark with real substance
    if (stripped.endsWith('?')) {
      return stripped;
    }

    // Strong interview / meeting question phrasing even when STT omits '?'
    const withoutLeadIn = stripped.replace(
      /^(okay|ok|great|alright|all right|so|well|now|sure|awesome|interesting)[,.\s]+/i,
      ''
    );
    if (
      withoutLeadIn.split(/\s+/).length >= 4 &&
      INTERVIEW_PROMPT_STARTERS.some((re) => re.test(withoutLeadIn))
    ) {
      return withoutLeadIn;
    }
  }

  return null;
}
