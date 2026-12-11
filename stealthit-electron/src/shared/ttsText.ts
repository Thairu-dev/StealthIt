/**
 * Converts a Markdown / KaTeX AI reply into clean, natural spoken prose
 * suitable for Text-to-Speech (TTS) synthesis.
 */
export function prepareTextForSpeech(markdown: string, maxChars = 1200): string {
  if (!markdown || !markdown.trim()) return '';

  let text = markdown;

  // Strip our inline early-stop notice if present
  text = text.replace(/\*\(Stopped early by [^)]+\)\*/gi, '');

  // Replace fenced code blocks with a brief spoken cue
  text = text.replace(/```[\s\S]*?```/g, ' See the code snippet on screen. ');

  // Convert Markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, '$1');

  // Remove bare URLs
  text = text.replace(/https?:\/\/\S+/g, '');

  // Strip display & inline LaTeX delimiters while keeping readable math text
  text = text
    .replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\ge\b/g, ' greater than or equal to ')
    .replace(/\\le\b/g, ' less than or equal to ')
    .replace(/\\neq\b/g, ' not equal to ')
    .replace(/\\times\b/g, ' times ')
    .replace(/\\[a-zA-Z]+/g, ' ');

  // Strip Markdown formatting symbols (headers, bold, italic, inline code, blockquotes, bullets)
  text = text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '');

  // Collapse whitespace & newlines into smooth sentences
  text = text
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (text.length <= maxChars) return text;

  // Truncate cleanly at a sentence boundary
  const slice = text.slice(0, maxChars);
  const lastEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
  if (lastEnd > maxChars * 0.5) {
    return slice.slice(0, lastEnd + 1).trim();
  }
  return `${slice.trim()}…`;
}
