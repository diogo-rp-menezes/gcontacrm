import { decryptSecret } from './crypto';
import { db, newId } from './db';

export type WhatsAppProvider = 'off' | 'evolution_api' | 'meta_cloud';

export interface ResolvedWhatsAppConfig {
  provider: WhatsAppProvider;
  base_url: string;
  instance: string;
  api_key: string;
  phone_number_id: string;
  access_token: string;
  configured: boolean;
  source: 'env' | 'database' | 'none';
}

export interface WhatsAppAttachment {
  filename: string;
  content: Buffer;
  mimeType?: string;
}

export interface WhatsAppSendResult {
  ok: boolean;
  provider: WhatsAppProvider | 'wa_me';
  status: 'smtp_sent' | 'outbox_stored' | 'failed';
  message_id: string | null;
  error_message: string | null;
  wa_me_url: string | null;
  normalized_phone: string | null;
}

/**
 * Normalizes Brazilian and international phone numbers to E.164 digits only (without "+").
 * Examples:
 * - "(11) 99999-8888" -> "5511999998888"
 * - "011 98765-4321" -> "5511987654321"
 * - "+55 (47) 99123-4567" -> "5547991234567"
 */
export function normalizeWhatsAppPhone(raw: string | null | undefined): string | null {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Brazilian local number with leading 0 (e.g. 011999998888)
  if (digits.length === 12 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  // Brazilian DDD + 8 or 9 digits -> add country code 55
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export function buildWaMeUrl(rawPhone: string | null | undefined, text: string): string | null {
  const digits = normalizeWhatsAppPhone(rawPhone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function normalizeProvider(raw: unknown): WhatsAppProvider {
  const v = String(raw || 'off').trim().toLowerCase();
  if (v === 'evolution_api' || v === 'evolution') return 'evolution_api';
  if (v === 'meta_cloud' || v === 'meta') return 'meta_cloud';
  return 'off';
}

export function resolveWhatsAppConfig(): ResolvedWhatsAppConfig {
  const envProvider = normalizeProvider(process.env.WHATSAPP_PROVIDER);
  if (envProvider === 'evolution_api') {
    const base_url = String(process.env.EVOLUTION_BASE_URL || '').trim().replace(/\/+$/, '');
    const instance = String(process.env.EVOLUTION_INSTANCE || '').trim();
    const api_key = String(process.env.EVOLUTION_API_KEY || '').trim();
    const configured = Boolean(base_url && instance && api_key);
    return {
      provider: 'evolution_api',
      base_url,
      instance,
      api_key,
      phone_number_id: '',
      access_token: '',
      configured,
      source: configured ? 'env' : 'none',
    };
  }
  if (envProvider === 'meta_cloud') {
    const phone_number_id = String(process.env.META_WA_PHONE_NUMBER_ID || '').trim();
    const access_token = String(process.env.META_WA_ACCESS_TOKEN || '').trim();
    const configured = Boolean(phone_number_id && access_token);
    return {
      provider: 'meta_cloud',
      base_url: '',
      instance: '',
      api_key: '',
      phone_number_id,
      access_token,
      configured,
      source: configured ? 'env' : 'none',
    };
  }

  const row = db
    .prepare(
      `SELECT whatsapp_provider, whatsapp_base_url, whatsapp_instance, whatsapp_api_key,
              whatsapp_phone_number_id, whatsapp_access_token
       FROM office_config WHERE id = 'default'`,
    )
    .get() as Record<string, unknown> | undefined;

  const provider = normalizeProvider(row?.whatsapp_provider);
  const base_url = String(row?.whatsapp_base_url || '').trim().replace(/\/+$/, '');
  const instance = String(row?.whatsapp_instance || '').trim();
  const api_key = decryptSecret(row?.whatsapp_api_key ? String(row.whatsapp_api_key) : null);
  const phone_number_id = String(row?.whatsapp_phone_number_id || '').trim();
  const access_token = decryptSecret(
    row?.whatsapp_access_token ? String(row.whatsapp_access_token) : null,
  );

  const configured =
    (provider === 'evolution_api' && Boolean(base_url && instance && api_key)) ||
    (provider === 'meta_cloud' && Boolean(phone_number_id && access_token));

  return {
    provider,
    base_url,
    instance,
    api_key,
    phone_number_id,
    access_token,
    configured,
    source: configured ? 'database' : 'none',
  };
}

export function buildEvolutionPayload(params: {
  phoneDigits: string;
  text: string;
  attachment?: WhatsAppAttachment | null;
}): { endpointPath: string; body: Record<string, unknown> } {
  if (params.attachment) {
    return {
      endpointPath: 'message/sendMedia',
      body: {
        number: params.phoneDigits,
        mediatype: 'document',
        mimetype: params.attachment.mimeType || 'application/pdf',
        caption: params.text,
        media: params.attachment.content.toString('base64'),
        fileName: params.attachment.filename,
      },
    };
  }
  return {
    endpointPath: 'message/sendText',
    body: {
      number: params.phoneDigits,
      text: params.text,
    },
  };
}

export async function sendWhatsAppMessage(params: {
  toPhone: string;
  text: string;
  attachment?: WhatsAppAttachment | null;
  overrideConfig?: Partial<ResolvedWhatsAppConfig>;
}): Promise<WhatsAppSendResult> {
  const digits = normalizeWhatsAppPhone(params.toPhone);
  if (!digits) {
    return {
      ok: false,
      provider: 'off',
      status: 'failed',
      message_id: null,
      error_message: 'Número de WhatsApp inválido. Informe DDD + número (ex.: 11999998888).',
      wa_me_url: null,
      normalized_phone: null,
    };
  }

  const baseCfg = resolveWhatsAppConfig();
  const cfg: ResolvedWhatsAppConfig = {
    ...baseCfg,
    ...params.overrideConfig,
    base_url: String(params.overrideConfig?.base_url ?? baseCfg.base_url)
      .trim()
      .replace(/\/+$/, ''),
    instance: String(params.overrideConfig?.instance ?? baseCfg.instance).trim(),
    api_key:
      params.overrideConfig?.api_key && params.overrideConfig.api_key.trim()
        ? params.overrideConfig.api_key.trim()
        : baseCfg.api_key,
    phone_number_id: String(
      params.overrideConfig?.phone_number_id ?? baseCfg.phone_number_id,
    ).trim(),
    access_token:
      params.overrideConfig?.access_token && params.overrideConfig.access_token.trim()
        ? params.overrideConfig.access_token.trim()
        : baseCfg.access_token,
  };
  cfg.configured =
    (cfg.provider === 'evolution_api' && Boolean(cfg.base_url && cfg.instance && cfg.api_key)) ||
    (cfg.provider === 'meta_cloud' && Boolean(cfg.phone_number_id && cfg.access_token));

  const waMeUrl = buildWaMeUrl(digits, params.text);

  if (cfg.provider === 'off' || !cfg.configured) {
    return {
      ok: false,
      provider: 'wa_me',
      status: 'outbox_stored',
      message_id: null,
      error_message:
        'Integração automática de WhatsApp não configurada. Registro salvo com link manual wa.me.',
      wa_me_url: waMeUrl,
      normalized_phone: digits,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    if (cfg.provider === 'evolution_api') {
      const { endpointPath, body } = buildEvolutionPayload({
        phoneDigits: digits,
        text: params.text,
        attachment: params.attachment,
      });
      const url = `${cfg.base_url}/${endpointPath}/${encodeURIComponent(cfg.instance)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.api_key,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const textBody = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(textBody) as Record<string, unknown>;
      } catch {
        // raw text fallback
      }
      if (!res.ok) {
        const detail =
          (typeof parsed.message === 'string' && parsed.message) ||
          (typeof parsed.error === 'string' && parsed.error) ||
          textBody.slice(0, 220) ||
          `HTTP ${res.status}`;
        return {
          ok: false,
          provider: 'evolution_api',
          status: 'failed',
          message_id: null,
          error_message: `Evolution API (${res.status}): ${detail}`,
          wa_me_url: waMeUrl,
          normalized_phone: digits,
        };
      }
      const keyObj = parsed.key as Record<string, unknown> | undefined;
      const msgId =
        (keyObj?.id ? String(keyObj.id) : null) ||
        (parsed.id ? String(parsed.id) : null) ||
        `evo-${Date.now()}`;
      return {
        ok: true,
        provider: 'evolution_api',
        status: 'smtp_sent',
        message_id: msgId,
        error_message: null,
        wa_me_url: waMeUrl,
        normalized_phone: digits,
      };
    }

    // Meta WhatsApp Cloud API Official (Graph API v21.0)
    const graphBase = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phone_number_id)}`;
    let payload: Record<string, unknown>;

    if (params.attachment) {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      const mime = params.attachment.mimeType || 'application/pdf';
      form.append('type', mime);
      form.append(
        'file',
        new Blob([new Uint8Array(params.attachment.content)], { type: mime }),
        params.attachment.filename,
      );
      const uploadRes = await fetch(`${graphBase}/media`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.access_token}`,
        },
        body: form,
        signal: controller.signal,
      });
      const uploadJson = (await uploadRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!uploadRes.ok || !uploadJson.id) {
        const errObj = uploadJson.error as Record<string, unknown> | undefined;
        return {
          ok: false,
          provider: 'meta_cloud',
          status: 'failed',
          message_id: null,
          error_message: `Meta Cloud Upload (${uploadRes.status}): ${String(errObj?.message || 'Falha ao subir anexo')}`,
          wa_me_url: waMeUrl,
          normalized_phone: digits,
        };
      }
      payload = {
        messaging_product: 'whatsapp',
        to: digits,
        type: 'document',
        document: {
          id: String(uploadJson.id),
          caption: params.text,
          filename: params.attachment.filename,
        },
      };
    } else {
      payload = {
        messaging_product: 'whatsapp',
        to: digits,
        type: 'text',
        text: { body: params.text },
      };
    }

    const sendRes = await fetch(`${graphBase}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.access_token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const sendJson = (await sendRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!sendRes.ok) {
      const errObj = sendJson.error as Record<string, unknown> | undefined;
      return {
        ok: false,
        provider: 'meta_cloud',
        status: 'failed',
        message_id: null,
        error_message: `Meta Cloud API (${sendRes.status}): ${String(errObj?.message || 'Falha no envio')}`,
        wa_me_url: waMeUrl,
        normalized_phone: digits,
      };
    }
    const messagesArr = Array.isArray(sendJson.messages)
      ? (sendJson.messages as Array<{ id?: string }>)
      : [];
    return {
      ok: true,
      provider: 'meta_cloud',
      status: 'smtp_sent',
      message_id: messagesArr[0]?.id || `meta-${Date.now()}`,
      error_message: null,
      wa_me_url: waMeUrl,
      normalized_phone: digits,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Tempo limite excedido ao conectar na API de WhatsApp (15s).'
          : err.message
        : 'Erro desconhecido ao enviar WhatsApp.';
    return {
      ok: false,
      provider: cfg.provider,
      status: 'failed',
      message_id: null,
      error_message: msg,
      wa_me_url: waMeUrl,
      normalized_phone: digits,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchNativeWhatsApp(params: {
  clientId?: string | null;
  obligationId?: string | null;
  templateId?: string | null;
  category?: string;
  toPhone: string;
  subject: string;
  body: string;
  attachment?: WhatsAppAttachment | null;
  sentBy: string;
}): Promise<{
  id: string;
  status: 'smtp_sent' | 'outbox_stored' | 'failed';
  provider: string;
  message_id: string | null;
  error_message: string | null;
  wa_me_url: string | null;
  sent_at: string;
}> {
  const id = newId();
  const sentAt = new Date().toISOString();
  const cleanSubject = params.subject.replace(/[\r\n]+/g, ' ').trim();
  const fullText = cleanSubject ? `*${cleanSubject}*\n\n${params.body.trim()}` : params.body.trim();
  const result = await sendWhatsAppMessage({
    toPhone: params.toPhone,
    text: fullText,
    attachment: params.attachment,
  });

  const recipientLabel = result.normalized_phone
    ? `+${result.normalized_phone}`
    : params.toPhone.trim();

  db.prepare(
    `INSERT INTO outbox_emails (
       id, client_id, obligation_id, template_id, category, channel, attachment_name,
       to_email, subject, body, signature, status, provider, message_id, error_message, sent_by, sent_at
     ) VALUES (?, ?, ?, ?, ?, 'whatsapp', ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.clientId || null,
    params.obligationId || null,
    params.templateId || null,
    String(params.category || 'GERAL').toUpperCase(),
    params.attachment?.filename || null,
    recipientLabel,
    cleanSubject || 'Mensagem WhatsApp',
    params.body.trim(),
    result.status,
    result.provider,
    result.message_id,
    result.error_message,
    params.sentBy,
    sentAt,
  );

  return {
    id,
    status: result.status,
    provider: result.provider,
    message_id: result.message_id,
    error_message: result.error_message,
    wa_me_url: result.wa_me_url,
    sent_at: sentAt,
  };
}
