import fs from 'node:fs';
import path from 'node:path';
import {
  generateVAPIDKeys,
  sendNotification as defaultSendNotification,
  setVapidDetails,
} from 'web-push';
import { DATA_DIR, db } from './db';
import {
  formatPushNotificationPayload,
  normalizePushPreferences,
  shouldDispatchPushNotification,
} from '../src/lib/pushLogic';
import type { NotificationItem } from '../src/types/crm';

export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedVapid: VapidKeyPair | null = null;
let vapidConfigured = false;

export function getVapidKeys(env: NodeJS.ProcessEnv = process.env): VapidKeyPair {
  if (cachedVapid) return cachedVapid;

  const envPub = String(env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(env.VAPID_SUBJECT || 'mailto:contato@contacrm.com.br').trim();

  if (envPub && envPriv) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject };
    return cachedVapid;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const keyFile = path.join(DATA_DIR, '.vapid_keys.json');
  try {
    if (fs.existsSync(keyFile)) {
      const parsed = JSON.parse(fs.readFileSync(keyFile, 'utf8')) as {
        publicKey?: string;
        privateKey?: string;
      };
      if (parsed.publicKey && parsed.privateKey) {
        cachedVapid = {
          publicKey: parsed.publicKey,
          privateKey: parsed.privateKey,
          subject,
        };
        return cachedVapid;
      }
    }
  } catch {
    // regenerate below
  }

  const generated = generateVAPIDKeys();
  try {
    fs.writeFileSync(
      keyFile,
      JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
      { encoding: 'utf8', mode: 0o600 },
    );
  } catch {
    // fallback in-memory
  }

  cachedVapid = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };
  return cachedVapid;
}

function ensureVapidConfigured(): void {
  if (vapidConfigured) return;
  const keys = getVapidKeys();
  setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  vapidConfigured = true;
}

export interface WebPushDispatchSummary {
  attempted: number;
  sent: number;
  pruned: number;
  failed: number;
}

export async function dispatchWebPushNotification(
  userId: string,
  notification: NotificationItem,
  sender: typeof defaultSendNotification = defaultSendNotification,
): Promise<WebPushDispatchSummary> {
  const prefRow = db
    .prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`)
    .get(userId) as Record<string, unknown> | undefined;

  const prefs = normalizePushPreferences(
    prefRow
      ? {
          push_enabled: Boolean(prefRow.push_enabled),
          notify_new_requests: Boolean(prefRow.notify_new_requests),
          notify_messages: Boolean(prefRow.notify_messages),
          notify_deadlines: Boolean(prefRow.notify_deadlines),
          notify_documents: Boolean(prefRow.notify_documents ?? 1),
          notify_team: Boolean(prefRow.notify_team ?? 1),
          in_app_toast_enabled: Boolean(prefRow.in_app_toast_enabled ?? 1),
          quiet_hours_enabled: Boolean(prefRow.quiet_hours_enabled ?? 0),
          quiet_hours_start: String(prefRow.quiet_hours_start || '22:00'),
          quiet_hours_end: String(prefRow.quiet_hours_end || '07:00'),
          background_only: Boolean(prefRow.background_only),
          poll_interval_sec: Number(prefRow.poll_interval_sec || 15),
        }
      : undefined,
  );

  // Server-side push targets offline/background devices so pass isDocumentHidden: true
  if (!shouldDispatchPushNotification(notification, prefs, { isDocumentHidden: true })) {
    return { attempted: 0, sent: 0, pruned: 0, failed: 0 };
  }

  const subs = db
    .prepare(`SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?`)
    .all(userId) as { id: string; endpoint: string; p256dh: string; auth: string }[];

  if (subs.length === 0) {
    return { attempted: 0, sent: 0, pruned: 0, failed: 0 };
  }

  ensureVapidConfigured();
  const payload = JSON.stringify(formatPushNotificationPayload(notification));

  let sent = 0;
  let pruned = 0;
  let failed = 0;

  for (const sub of subs) {
    try {
      await sender(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.p256dh,
            auth: sub.auth,
          },
        },
        payload,
        { TTL: 3600 },
      );
      sent += 1;
    } catch (err: any) {
      const statusCode = Number(err?.statusCode || 0);
      if (statusCode === 404 || statusCode === 410) {
        db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(sub.id);
        pruned += 1;
      } else {
        failed += 1;
      }
    }
  }

  return { attempted: subs.length, sent, pruned, failed };
}
