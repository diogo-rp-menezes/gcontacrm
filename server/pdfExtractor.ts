import crypto from 'node:crypto';
import zlib from 'node:zlib';

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_m, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractTextFromPdfOperators(streamText: string): string {
  const chunks: string[] = [];
  // Match literal strings inside (...) followed by Tj or inside [...] TJ
  const literalRegex = /\((?:\\.|[^\\()])*\)/g;
  let match: RegExpExecArray | null;
  while ((match = literalRegex.exec(streamText)) !== null) {
    const inner = match[0].slice(1, -1);
    const decoded = decodePdfLiteralString(inner).trim();
    if (decoded) chunks.push(decoded);
  }
  return chunks.join(' ');
}

function extractTextFromPdfBuffer(buffer: Buffer): string {
  const latin1 = buffer.toString('latin1');
  const extractedParts: string[] = [];

  // 1. Scan all stream ... endstream blocks (attempt zlib inflate for FlateDecode)
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let streamCount = 0;
  while ((match = streamRegex.exec(latin1)) !== null && streamCount < 80) {
    streamCount += 1;
    const rawStream = Buffer.from(match[1], 'latin1');
    let contentStr = '';
    try {
      const inflated = zlib.inflateSync(rawStream);
      contentStr = inflated.toString('latin1');
    } catch {
      // Not FlateDecode or raw uncompressed stream
      contentStr = match[1];
    }

    if (contentStr.includes('Tj') || contentStr.includes('TJ') || contentStr.includes('BT')) {
      const text = extractTextFromPdfOperators(contentStr);
      if (text) extractedParts.push(text);
    }
  }

  // 2. Fallback: if PDF had plain text outside streams or simple structure
  if (extractedParts.length === 0) {
    const plainFallback = extractTextFromPdfOperators(latin1);
    if (plainFallback) extractedParts.push(plainFallback);
  }

  // 3. Last resort: extract printable sequences if buffer is actually text masquerading as .pdf (e.g. demo/test files)
  const combined = extractedParts.join('\n').replace(/\s+/g, ' ').trim();
  if (combined.length >= 12) {
    return combined.slice(0, 12000);
  }

  const utf8Text = buffer.toString('utf8');
  if (!utf8Text.startsWith('%PDF-')) {
    return utf8Text.replace(/\s+/g, ' ').trim().slice(0, 12000);
  }

  return combined;
}

/**
 * Extracts readable text from PDF, TXT, XML, CSV, or JSON buffers natively with zero external binaries.
 */
export function extractDocumentText(buffer: Buffer, originalFilename: string, mimeType?: string): string {
  const lowerName = (originalFilename || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  if (lowerName.endsWith('.pdf') || lowerMime.includes('pdf')) {
    return extractTextFromPdfBuffer(buffer);
  }

  if (
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.csv') ||
    lowerName.endsWith('.xml') ||
    lowerName.endsWith('.json') ||
    lowerName.endsWith('.ofx') ||
    lowerMime.startsWith('text/') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('json')
  ) {
    return buffer.toString('utf8').replace(/\s+/g, ' ').trim().slice(0, 12000);
  }

  return '';
}
