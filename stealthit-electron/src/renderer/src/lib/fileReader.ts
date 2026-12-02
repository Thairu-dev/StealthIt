export interface AttachedFile {
  id: string;
  name: string;
  kind: 'text' | 'image';
  content: string; // plain text for 'text', base64 dataUrl for 'image'
  sizeBytes: number;
}

const MAX_TEXT_CHARS = 24000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Lightweight best-effort text extractor for uncompressed/simple PDFs in-memory.
 * Falls back cleanly with a helpful error if the PDF is scanned or compressed binary.
 */
async function extractPdfText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const latin1 = new TextDecoder('latin1').decode(buf);

  const chunks: string[] = [];
  const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let match: RegExpExecArray | null = tjRegex.exec(latin1);
  while (match !== null) {
    const cleaned = match[1]
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '')
      .replace(/\\t/g, ' ')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .trim();
    if (cleaned) chunks.push(cleaned);
    match = tjRegex.exec(latin1);
  }

  const joined = chunks.join(' ').replace(/\s{2,}/g, ' ').trim();
  if (joined.length < 20) {
    throw new Error(
      `Could not extract plain text from "${file.name}" (it may be compressed or scanned). Export as .txt/.md or copy-paste its text instead.`
    );
  }
  return joined.slice(0, MAX_TEXT_CHARS);
}

/**
 * Zero-dependency in-memory `.docx` extractor using ZIP Central Directory
 * parsing + Chromium's built-in `DecompressionStream('deflate-raw')` and
 * `DOMParser`. Handles Word, Google Docs, and LibreOffice `.docx` exports
 * (including data-descriptor ZIP entries).
 */
async function extractDocxText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`"${file.name}" does not appear to be a valid .docx archive.`);
  }

  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdEnd = cdOffset + cdSize;
  const decoder = new TextDecoder('utf-8');

  let xmlText: string | null = null;
  let pos = cdOffset;
  while (pos + 46 <= cdEnd && pos + 46 <= bytes.length) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    const entryName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

    if (entryName === 'word/document.xml') {
      if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
        throw new Error(`Corrupted ZIP entry in "${file.name}".`);
      }
      const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const compressed = bytes.subarray(dataStart, dataStart + compressedSize);

      if (method === 0) {
        xmlText = decoder.decode(compressed);
      } else if (method === 8) {
        const ds = new DecompressionStream('deflate-raw');
        const inflated = new Blob([compressed]).stream().pipeThrough(ds);
        xmlText = await new Response(inflated).text();
      } else {
        throw new Error(`Unsupported ZIP compression method (${method}) in "${file.name}".`);
      }
      break;
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  if (!xmlText) {
    throw new Error(`Could not find document text inside "${file.name}".`);
  }

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const paragraphs = Array.from(doc.getElementsByTagName('w:p'));
  const lines: string[] = [];

  for (const p of paragraphs) {
    let line = '';
    const walker = doc.createTreeWalker(p, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode() as Element | null;
    while (node) {
      if (node.tagName === 'w:t') {
        line += node.textContent ?? '';
      } else if (node.tagName === 'w:tab') {
        line += '\t';
      } else if (node.tagName === 'w:br' || node.tagName === 'w:cr') {
        line += '\n';
      }
      node = walker.nextNode() as Element | null;
    }
    const trimmedLine = line.replace(/[ \t]+/g, ' ').trim();
    if (trimmedLine) lines.push(trimmedLine);
  }

  const joined = lines.join('\n').trim();
  if (!joined) {
    throw new Error(`No readable text was found inside "${file.name}".`);
  }

  return joined.length > MAX_TEXT_CHARS
    ? `${joined.slice(0, MAX_TEXT_CHARS)}\n\n[Truncated at ${MAX_TEXT_CHARS.toLocaleString()} characters]`
    : joined;
}

export async function readAttachmentFile(file: File): Promise<AttachedFile> {
  const lower = file.name.toLowerCase();
  const id = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lower)) {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error(`Image "${file.name}" is larger than 8 MB.`);
    }
    const dataUrl = await readAsDataUrl(file);
    return {
      id,
      name: file.name || 'pasted-image.png',
      kind: 'image',
      content: dataUrl,
      sizeBytes: file.size,
    };
  }

  if (
    lower.endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const text = await extractDocxText(file);
    return {
      id,
      name: file.name,
      kind: 'text',
      content: text,
      sizeBytes: file.size,
    };
  }

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    const text = await extractPdfText(file);
    return {
      id,
      name: file.name,
      kind: 'text',
      content: text,
      sizeBytes: file.size,
    };
  }

  // Plain text, Markdown, CSV, JSON, source code, logs
  const rawText = await file.text();
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error(`File "${file.name}" is empty.`);
  }

  const truncated =
    trimmed.length > MAX_TEXT_CHARS
      ? `${trimmed.slice(0, MAX_TEXT_CHARS)}\n\n[Truncated at ${MAX_TEXT_CHARS.toLocaleString()} characters]`
      : trimmed;

  return {
    id,
    name: file.name,
    kind: 'text',
    content: truncated,
    sizeBytes: file.size,
  };
}
