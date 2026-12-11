const TRIVIAL_QUESTION_PATTERNS: RegExp[] = [
  /^(right|okay|ok|yeah|yes|no|huh|what|sorry|pardon|really|seriously|sure|correct)\??$/i,
  /^(you know|know what i mean|does that make sense|make sense|sound good|sounds good|all good|got it|see what i mean|is that clear|am i right|are we good)\??$/i,
  /^(can you hear me|can everyone hear me|are you there|are you able to see my screen|can you see my screen|is my screen visible|how are you|how are you doing|how's it going|how have you been|how was your weekend|how is your day)\??$/i,
];

const INTERVIEW_PROMPT_STARTERS: RegExp[] = [
  /^(tell me about|walk me through|talk me through|describe|explain|introduce yourself|give me an example|share an example)/i,
  /^(i'd love to hear|i'd like to hear|i'd like to know|let's talk about|let's discuss)/i,
  /^(can you (explain|describe|tell|walk|share|give|compare|clarify|elaborate|talk|show))/i,
  /^(could you (explain|describe|tell|walk|share|give|compare|clarify|elaborate|talk|show))/i,
  /^(would you (explain|describe|recommend|choose|prefer|design|handle|approach|say))/i,
  /^(how (would|do|did|have|can|could|should|about) (you|we|this|that|it|does))\b/i,
  /^(why (do|did|would|are|is|should) (you|we|this|that|it))\b/i,
  /^(what (would|do|did|are|is|were|was|about|makes|happens))\b/i,
  /^(what's|whats|who's|how's|where's)\s+(your|the|a|an|one)\b/i,
  /^(where do you see yourself|when have you|which (approach|architecture|tool|technology|option|one))\b/i,
  /^(have you ever|do you have experience|do you know|are you familiar with)\b/i,
];

function matchSentenceAsQuestion(rawSentence: string): string | null {
  const stripped = rawSentence.replace(/^[,\s-]+/, '').trim();
  const words = stripped.split(/\s+/).filter(Boolean);
  if (words.length < 3 || stripped.length < 12) return null;

  if (TRIVIAL_QUESTION_PATTERNS.some((re) => re.test(stripped))) {
    return null;
  }

  // Explicit question mark with real substance
  if (stripped.endsWith('?')) {
    return stripped;
  }

  // Check the whole sentence (after stripping conversational lead-ins) AND
  // the last comma-separated clause (e.g. "That's great, so how would you handle scaling")
  const variants = [
    stripped.replace(
      /^(okay|ok|great|alright|all right|so|well|now|sure|awesome|interesting|yeah|yes|right|thanks|thank you)[,.\s]+/i,
      ''
    ),
  ];
  const commaParts = stripped.split(/,\s+/);
  if (commaParts.length > 1) {
    const tailClause = commaParts[commaParts.length - 1]
      .replace(/^(and|but|so|well|now|then)\s+/i, '')
      .trim();
    if (tailClause) variants.push(tailClause);
  }

  for (const variant of variants) {
    if (
      variant.split(/\s+/).length >= 4 &&
      variant.length >= 16 &&
      INTERVIEW_PROMPT_STARTERS.some((re) => re.test(variant))
    ) {
      return variant;
    }
  }

  return null;
}

/**
 * Inspects a finalized transcript turn from the other speaker (`them`) and
 * returns the most recent unanswered detected question/prompt string if it
 * warrants an automatic AI answer, or `null` for casual chatter / mic checks.
 */
export function detectDirectQuestion(
  rawText: string,
  alreadyAnswered?: ReadonlySet<string>
): string | null {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 12) return null;

  // Inspect up to the last 5 sentences (most recent first) so merged multi-sentence
  // chunks — e.g. a question followed by "Take your time, feel free to think about it." —
  // still trigger cleanly without re-triggering earlier answered questions.
  const sentences = cleaned
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const candidates = sentences.slice(-5).reverse();

  for (const candidate of candidates) {
    const matched = matchSentenceAsQuestion(candidate);
    if (!matched) continue;
    if (alreadyAnswered?.has(matched.toLowerCase())) continue;
    return matched;
  }

  return null;
}
