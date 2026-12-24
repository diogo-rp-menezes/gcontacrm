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

function extractTextFallbackFromPdfBuffer(buffer: Buffer): string {
  const latin1 = buffer.toString('latin1');
  const extractedParts: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let streamCount = 0;
  while ((match = streamRegex.exec(latin1)) !== null && streamCount < 60) {
    streamCount += 1;
    const rawStream = Buffer.from(match[1], 'latin1');
    let contentStr = '';
    try {
      contentStr = zlib.inflateSync(rawStream).toString('latin1');
    } catch {
      contentStr = match[1];
    }
    const literalRegex = /\((?:\\.|[^\\()])*\)/g;
    let lit: RegExpExecArray | null;
    while ((lit = literalRegex.exec(contentStr)) !== null) {
      const decoded = decodePdfLiteralString(lit[0].slice(1, -1)).trim();
      if (decoded) extractedParts.push(decoded);
    }
  }
  const combined = extractedParts.join(' ').replace(/\s+/g, ' ').trim();
  if (combined.length >= 12) return combined.slice(0, 20000);
  const utf8Text = buffer.toString('utf8');
  if (!utf8Text.startsWith('%PDF-')) {
    return utf8Text.replace(/\s+/g, ' ').trim().slice(0, 20000);
  }
  return combined;
}

async function extractTextWithPdfJs(buffer: Buffer): Promise<string> {
  // Dynamically import Mozilla pdfjs-dist legacy Node build (pure JS, full CID/ToUnicode support)
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const maxPages = Math.min(pdfDoc.numPages, 10);
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();

    // Sort items top-to-bottom (descending Y), then left-to-right (ascending X)
    const items = (content.items as Array<{ str?: string; transform?: number[] }>)
      .filter((it) => typeof it.str === 'string' && it.str.trim().length > 0)
      .map((it) => ({
        str: it.str!.trim(),
        x: Array.isArray(it.transform) ? Number(it.transform[4] || 0) : 0,
        y: Array.isArray(it.transform) ? Number(it.transform[5] || 0) : 0,
      }))
      .sort((a, b) => {
        if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
        return a.x - b.x;
      });

    const lines: string[] = [];
    let currentLine: string[] = [];
    let lastY: number | null = null;
    for (const item of items) {
      if (lastY !== null && Math.abs(item.y - lastY) > 4) {
        if (currentLine.length > 0) lines.push(currentLine.join(' '));
        currentLine = [];
      }
      currentLine.push(item.str);
      lastY = item.y;
    }
    if (currentLine.length > 0) lines.push(currentLine.join(' '));
    pageTexts.push(lines.join('\n'));
  }

  await loadingTask.destroy();
  return pageTexts.join('\n\n').trim().slice(0, 20000);
}

/**
 * Extracts readable text from real PDFs (including CID/TrueType/ToUnicode fonts from Caixa FGTS Digital,
 * Receita Federal DARF/DAS, and payroll systems) as well as TXT, XML, CSV, and JSON files.
 */
export async function extractDocumentText(
  buffer: Buffer,
  originalFilename: string,
  mimeType?: string,
): Promise<string> {
  const lowerName = (originalFilename || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  if (lowerName.endsWith('.pdf') || lowerMime.includes('pdf')) {
    const startsWithPdf = buffer.subarray(0, 5).toString('latin1') === '%PDF-';
    if (startsWithPdf) {
      try {
        const text = await extractTextWithPdfJs(buffer);
        if (text.length > 0) return text;
      } catch {
        // Fallback below
      }
    }
    return extractTextFallbackFromPdfBuffer(buffer);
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
    return buffer.toString('utf8').replace(/\s+/g, ' ').trim().slice(0, 20000);
  }

  return '';
}
