import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEvolutionPayload,
  buildWaMeUrl,
  normalizeWhatsAppPhone,
} from '../server/whatsappService';
import { formatFriendlySmtpError, sanitizeSmtpPassword } from '../server/nativeServices';
import { buildAppPath, parseAppLocation } from '../src/lib/router';

test('normalizeWhatsAppPhone normalizes Brazilian and international phone formats', () => {
  assert.equal(normalizeWhatsAppPhone('(11) 99999-8888'), '5511999998888');
  assert.equal(normalizeWhatsAppPhone('011 98765-4321'), '5511987654321');
  assert.equal(normalizeWhatsAppPhone('+55 (47) 99123-4567'), '5547991234567');
  assert.equal(normalizeWhatsAppPhone('47 3322-1100'), '554733221100');
  assert.equal(normalizeWhatsAppPhone('12345'), null);
  assert.equal(normalizeWhatsAppPhone(''), null);
});

test('buildWaMeUrl encodes message text cleanly', () => {
  const url = buildWaMeUrl('(11) 99999-8888', 'Guia DAS disponível!');
  assert.ok(url?.startsWith('https://wa.me/5511999998888?text='));
  assert.ok(url?.includes('Guia%20DAS'));
});

test('buildEvolutionPayload formats text and Base64 PDF media requests properly', () => {
  const textPayload = buildEvolutionPayload({
    phoneDigits: '5511999998888',
    text: 'Olá cliente',
  });
  assert.equal(textPayload.endpointPath, 'message/sendText');
  assert.deepEqual(textPayload.body, {
    number: '5511999998888',
    text: 'Olá cliente',
  });

  const pdfBuf = Buffer.from('%PDF-1.4 test');
  const mediaPayload = buildEvolutionPayload({
    phoneDigits: '5511999998888',
    text: 'Segue sua guia GFD',
    attachment: {
      filename: 'GFD_03-2026.pdf',
      content: pdfBuf,
      mimeType: 'application/pdf',
    },
  });
  assert.equal(mediaPayload.endpointPath, 'message/sendMedia');
  assert.equal(mediaPayload.body.mediatype, 'document');
  assert.equal(mediaPayload.body.fileName, 'GFD_03-2026.pdf');
  assert.equal(mediaPayload.body.media, pdfBuf.toString('base64'));
});

test('sanitizeSmtpPassword strips spaces only for Gmail App Passwords', () => {
  assert.equal(
    sanitizeSmtpPassword('abcd efgh ijkl mnop', 'smtp.gmail.com'),
    'abcdefghijklmnop',
  );
  assert.equal(
    sanitizeSmtpPassword('my pass with spaces', 'smtp.office365.com'),
    'my pass with spaces',
  );
});

test('formatFriendlySmtpError gives actionable Portuguese Gmail App Password guidance', () => {
  const msg = formatFriendlySmtpError(
    new Error('Invalid login: 535-5.7.8 Username and Password not accepted'),
    'smtp.gmail.com',
  );
  assert.ok(msg.includes('Senha de App'));
});

test('router maps /configuracoes to settings view', () => {
  assert.equal(buildAppPath('settings'), '/configuracoes');
  assert.equal(parseAppLocation('/configuracoes').view, 'settings');
});
