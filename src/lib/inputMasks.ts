import type { DocumentType } from '../types/crm';

export function maskCpf(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

/**
 * Progressive mask for numeric and RFB 2026 alphanumeric CNPJ:
 * First 12 characters accept [A-Z0-9]; last 2 check digits accept [0-9].
 * Format: XX.XXX.XXX/XXXX-DD
 */
export function maskCnpj(raw: string): string {
  const upper = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  let clean = '';
  for (let i = 0; i < upper.length && clean.length < 14; i++) {
    const ch = upper[i];
    if (clean.length < 12) {
      clean += ch;
    } else if (/\d/.test(ch)) {
      clean += ch;
    }
  }

  if (clean.length <= 2) return clean;
  if (clean.length <= 5) return `${clean.slice(0, 2)}.${clean.slice(2)}`;
  if (clean.length <= 8) return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5)}`;
  if (clean.length <= 12) {
    return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8)}`;
  }
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12)}`;
}

export function maskDocumentByType(type: DocumentType, raw: string): string {
  return type === 'CPF' ? maskCpf(raw) : maskCnpj(raw);
}

/**
 * Progressive mask for Brazilian landline (10 digits) and mobile/WhatsApp (11 digits).
 * Automatically strips country code 55 if 12-13 digits starting with 55 are pasted.
 */
export function maskBrazilianPhone(raw: string): string {
  let digits = String(raw || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);

  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

/**
 * Formats CNAE code (7 digits -> XXXX-X/XX) while preserving optional description text
 * (e.g. "6920601 - Atividades de contabilidade" -> "6920-6/01 - Atividades de contabilidade").
 */
export function maskCnae(raw: string): string {
  const str = String(raw || '');
  const descMatch = str.match(/^\s*([\d.\-/]+)\s*-\s*(.+)$/);
  if (descMatch) {
    const codeDigits = descMatch[1].replace(/\D/g, '').slice(0, 7);
    if (codeDigits.length === 7) {
      const formattedCode = `${codeDigits.slice(0, 4)}-${codeDigits.slice(4, 5)}/${codeDigits.slice(5, 7)}`;
      return `${formattedCode} - ${descMatch[2].trim()}`;
    }
    return str;
  }

  // If user is typing a description manually (contains letters), don't strip letters
  if (/[a-zA-ZÀ-ÿ]/.test(str)) {
    return str;
  }

  const digits = str.replace(/\D/g, '').slice(0, 7);
  if (digits.length <= 4) return digits;
  if (digits.length === 5) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 5)}/${digits.slice(5)}`;
}

export function maskUf(raw: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase()
    .slice(0, 2);
}

export function maskCep(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function maskCrcNumber(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9/-]/g, '')
    .slice(0, 24);
}
