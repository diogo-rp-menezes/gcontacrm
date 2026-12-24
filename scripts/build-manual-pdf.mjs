import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const MANUAL_DIR = path.join(ROOT, 'docs', 'manual-usuario');
const OUTPUT_PDF = path.join(MANUAL_DIR, 'ContaCRM-Manual-do-Usuario-e-Roteiro-de-Validacao.pdf');
const TEMP_HTML = path.join(MANUAL_DIR, '.manual-print.html');

const SOURCE_FILES = [
  'README.md',
  '01-JORNADA-GESTOR-CONFIGURACAO-E-CARTEIRA.md',
  '02-JORNADA-FECHAMENTO-FISCAL-E-DP.md',
  '03-JORNADA-ATENDIMENTO-COFRE-E-MOBILE.md',
  '04-JORNADA-CLIENTE-E-SEGURANCA.md',
];

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(text) {
  let out = escapeHtml(text);
  // Code spans first
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Markdown links [label](url) -> keep clean label in print PDF
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<span class="link-ref">$1</span>');
  // Bold + italic
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return out;
}

function renderMermaidAsVisualFlow() {
  const steps = [
    ['1', 'Gestor configura Equipe, Regras Fiscais e Modelos de PDF', 'Jornadas 1 e 2'],
    ['2', 'Novo Cliente entra na Carteira', 'Cadastro / CSV + Titular/Substituto + Onboarding'],
    ['3', 'Analista abre Agenda Fiscal no Calendário do Mês', 'Rotinas 100% Internas + Guias + Docs'],
    ['4', 'Fechamento em Lote na Caixa de Entrada Inteligente', 'Upload de até 30 PDFs • pdfjs-dist + SHA-256'],
    ['5', 'Aprovação em Lote', 'Baixa na Agenda + Cofre APPROVED + Notificação'],
    ['6', 'Cliente acessa Portal Unificado', 'Baixa PDF, Marca Pago e Envia Comprovante'],
    ['7', 'Interação Rápida Escritório ↔ Cliente', 'Solicitações, SLA Pause, Chat, WebRTC e Mobile PWA'],
    ['8', 'Governança e Auditoria', '2FA TOTP, Sessões Ativas e Diff Antes/Depois Imutável'],
  ];
  return `
    <div class="flow-grid">
      ${steps
        .map(
          ([num, title, sub]) => `
        <div class="flow-card">
          <div class="flow-num">${num}</div>
          <div class="flow-body">
            <div class="flow-title">${escapeHtml(title)}</div>
            <div class="flow-sub">${escapeHtml(sub)}</div>
          </div>
        </div>`,
        )
        .join('')}
    </div>
  `;
}

function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim().toLowerCase();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing ```
      if (lang === 'mermaid') {
        html.push(renderMermaidAsVisualFlow());
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      }
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      html.push('<hr />');
      i += 1;
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.*)$/.exec(line);
    if (hMatch) {
      const level = hMatch[1].length;
      html.push(`<h${level}>${renderInline(hMatch[2].trim())}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquotes
    if (line.trim().startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote>${quoteLines.map((q) => `<p>${renderInline(q)}</p>`).join('')}</blockquote>`);
      continue;
    }

    // Markdown Tables
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const parseCells = (row) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(line);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(parseCells(lines[i]));
        i += 1;
      }
      html.push(`
        <table>
          <thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>
          <tbody>
            ${rows
              .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`)
              .join('')}
          </tbody>
        </table>
      `);
      continue;
    }

    // Lists (bullet, checkbox, numbered)
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const isOrdered = /^\s*\d+\.\s+/.test(line);
      const tag = isOrdered ? 'ol' : 'ul';
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        const raw = lines[i];
        const indent = raw.match(/^(\s*)/)[1].length;
        let content = raw.replace(/^\s*([-*]|\d+\.)\s+/, '');
        let itemClass = indent >= 2 ? 'nested-item' : '';
        if (/^\[ \]\s+/.test(content)) {
          content = `<span class="chk">&#9744;</span> ${renderInline(content.slice(4))}`;
          itemClass = `${itemClass} check-item`.trim();
        } else if (/^\[x\]\s+/i.test(content)) {
          content = `<span class="chk checked">&#9745;</span> ${renderInline(content.slice(4))}`;
          itemClass = `${itemClass} check-item`.trim();
        } else {
          content = renderInline(content);
        }
        items.push(`<li${itemClass ? ` class="${itemClass}"` : ''}>${content}</li>`);
        i += 1;
      }
      html.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }

    // Blank line
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^---+$/.test(lines[i].trim()) &&
      !/^\s*([-*]|\d+\.)\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    html.push(`<p>${renderInline(paraLines.join(' '))}</p>`);
  }

  return html.join('\n');
}

const logoSvgPath = path.join(ROOT, 'public', 'pwa-icon.svg');
const logoSvg = fs.existsSync(logoSvgPath) ? fs.readFileSync(logoSvgPath, 'utf8') : '';

const chaptersHtml = SOURCE_FILES.map((file, idx) => {
  const md = fs.readFileSync(path.join(MANUAL_DIR, file), 'utf8');
  return `<section class="chapter ${idx > 0 ? 'page-break' : ''}">${markdownToHtml(md)}</section>`;
}).join('\n');

const fullHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>ContaCRM — Manual do Usuário e Roteiro de Validação</title>
  <style>
    @page {
      size: A4;
      margin: 18mm 16mm 18mm 16mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
      color: #0f172a;
      font-size: 10.2pt;
      line-height: 1.52;
      margin: 0;
      padding: 0;
    }
    .cover {
      page-break-after: always;
      height: 256mm;
      background: linear-gradient(155deg, #090e1a 0%, #111b33 65%, #0d2622 100%);
      color: #f8fafc;
      border-radius: 14px;
      padding: 26mm 20mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .cover-logo {
      width: 68px;
      height: 68px;
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 12px 30px rgba(0,0,0,0.4);
    }
    .cover-logo svg { width: 100%; height: 100%; display: block; }
    .cover-badge {
      display: inline-block;
      margin-top: 18px;
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(217, 119, 6, 0.2);
      border: 1px solid rgba(217, 119, 6, 0.55);
      color: #fbbf24;
      font-size: 9pt;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .cover h1 {
      font-size: 28pt;
      line-height: 1.15;
      margin: 18px 0 12px;
      color: #ffffff;
      border: none;
      padding: 0;
    }
    .cover p.subtitle {
      font-size: 12.5pt;
      color: #cbd5e1;
      max-width: 92%;
      margin: 0;
    }
    .cover-toc {
      background: rgba(15, 23, 42, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.22);
      border-radius: 12px;
      padding: 16px 20px;
      margin-top: 24px;
    }
    .cover-toc-title {
      font-size: 9pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #34d399;
      font-weight: 700;
      margin-bottom: 10px;
    }
    .cover-toc ul { list-style: none; padding: 0; margin: 0; }
    .cover-toc li {
      padding: 5px 0;
      border-bottom: 1px solid rgba(148, 163, 184, 0.14);
      font-size: 10pt;
      color: #e2e8f0;
    }
    .cover-toc li:last-child { border-bottom: none; }
    .cover-footer {
      display: flex;
      justify-content: space-between;
      font-size: 9pt;
      color: #94a3b8;
      border-top: 1px solid rgba(148, 163, 184, 0.2);
      padding-top: 12px;
    }
    .page-break { page-break-before: always; }
    h1 {
      font-size: 18pt;
      color: #090e1a;
      border-bottom: 2.5px solid #d97706;
      padding-bottom: 6px;
      margin: 0 0 12px;
    }
    h2 {
      font-size: 13pt;
      color: #0f172a;
      margin: 18px 0 8px;
      padding-left: 8px;
      border-left: 4px solid #10b981;
      page-break-after: avoid;
    }
    h3 {
      font-size: 11pt;
      color: #1e293b;
      margin: 13px 0 6px;
      page-break-after: avoid;
    }
    p { margin: 0 0 8px; }
    hr { border: none; border-top: 1px solid #e2e8f0; margin: 14px 0; }
    blockquote {
      margin: 10px 0;
      padding: 9px 13px;
      background: #fffbeb;
      border-left: 4px solid #d97706;
      border-radius: 6px;
      color: #78350f;
      font-size: 9.5pt;
      break-inside: avoid;
    }
    blockquote p:last-child { margin-bottom: 0; }
    code {
      font-family: Consolas, 'JetBrains Mono', monospace;
      font-size: 8.8pt;
      background: #f1f5f9;
      color: #0f172a;
      padding: 1px 4px;
      border-radius: 4px;
    }
    pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 10px 12px;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 8.6pt;
      line-height: 1.45;
      break-inside: avoid;
    }
    pre code { background: transparent; color: inherit; padding: 0; }
    ul, ol { margin: 4px 0 10px; padding-left: 20px; }
    li { margin-bottom: 4px; }
    li.check-item { list-style: none; margin-left: -18px; }
    li.nested-item { margin-left: 16px; }
    .chk {
      display: inline-block;
      font-size: 11.5pt;
      color: #d97706;
      margin-right: 4px;
      vertical-align: -1px;
    }
    .link-ref { color: #047857; font-weight: 600; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 10px 0 14px;
      font-size: 9pt;
      break-inside: avoid;
    }
    th {
      background: #0f172a;
      color: #ffffff;
      text-align: left;
      padding: 6px 8px;
      font-weight: 600;
    }
    td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
      vertical-align: top;
    }
    tr:nth-child(even) td { background: #f8fafc; }
    .flow-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin: 10px 0 14px;
      break-inside: avoid;
    }
    .flow-card {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
    }
    .flow-num {
      width: 22px;
      height: 22px;
      border-radius: 999px;
      background: #d97706;
      color: #fff;
      font-weight: 700;
      font-size: 9pt;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .flow-title { font-weight: 700; font-size: 9pt; color: #0f172a; }
    .flow-sub { font-size: 8pt; color: #475569; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="cover">
    <div>
      <div class="cover-logo">${logoSvg}</div>
      <div class="cover-badge">Enterprise Suite • Manual Oficial & Roteiro de Homologação</div>
      <h1>ContaCRM<br />Manual do Usuário e Roteiro de Validação</h1>
      <p class="subtitle">
        Guia prático orientado a rotinas reais de escritórios contábeis — cobrindo Governança, Gmail/WhatsApp Anti-Ban,
        Fechamento Fiscal & DP, Modelos de PDF, Caixa de Entrada em Lote, Atendimento WebRTC, Mobile PWA e Portal do Cliente.
      </p>
      <div class="cover-toc">
        <div class="cover-toc-title">Estrutura do Manual (8 Cenários Reais)</div>
        <ul>
          <li><strong>Visão Geral</strong> — Preparação, Contas de Demonstração, Ciclo Mensal e Painel de Homologação</li>
          <li><strong>Guia 01</strong> — Jornada do Gestor: Configuração, Equipe/CRC, Tela Inicial e Entrada de Cliente</li>
          <li><strong>Guia 02</strong> — Fechamento Fiscal & DP: Regras (3 Níveis), Modelos de PDF, Agenda e Caixa de Entrada</li>
          <li><strong>Guia 03</strong> — Atendimento, SLA Pause, WebRTC, Mobile PWA, Cofre, Links e Formulários Públicos</li>
          <li><strong>Guia 04</strong> — Portal do Cliente, Auditoria Zero-Vazamento, 2FA, Atalhos, Glossário e FAQ</li>
        </ul>
      </div>
    </div>
    <div class="cover-footer">
      <span>ContaCRM — Gestão Contábil & Portal do Cliente</span>
      <span>Edição Dezembro/2026 • Produção & Homologação (main)</span>
    </div>
  </div>
  ${chaptersHtml}
</body>
</html>`;

fs.writeFileSync(TEMP_HTML, fullHtml, 'utf8');

const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const browserBin = chromeCandidates.find((p) => fs.existsSync(p));
if (!browserBin) {
  throw new Error('Chrome ou Edge não encontrado para geração do PDF.');
}

const fileUrl = `file:///${TEMP_HTML.replace(/\\/g, '/')}`;
execFileSync(browserBin, [
  '--headless=new',
  '--disable-gpu',
  '--no-pdf-header-footer',
  `--print-to-pdf=${OUTPUT_PDF}`,
  fileUrl,
]);

fs.unlinkSync(TEMP_HTML);
const stat = fs.statSync(OUTPUT_PDF);
console.log(`PDF gerado com sucesso: ${OUTPUT_PDF} (${Math.round(stat.size / 1024)} KB)`);
