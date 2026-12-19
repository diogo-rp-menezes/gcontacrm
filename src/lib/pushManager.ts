import { api, getAccessToken } from './api';
import {
  DEFAULT_PUSH_PREFERENCES,
  formatPushNotificationPayload,
  normalizePushPreferences,
  shouldDispatchPushNotification,
  type PushNotificationPayload,
  type PushPreferences,
} from './pushLogic';
import type { NotificationItem } from '../types/crm';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export interface PushManagerState {
  supported: boolean;
  permission: BrowserNotificationPermission;
  swActive: boolean;
  workerRunning: boolean;
  pushSubscribed: boolean;
  subscriptionsCount: number;
  preferences: PushPreferences;
  lastCheckedAt: string | null;
  lastDispatched: PushNotificationPayload | null;
  busy: boolean;
  error: string | null;
}

type StateListener = (state: PushManagerState) => void;
type NotificationReceivedListener = (notification: NotificationItem, unreadCount?: number) => void;
type EntityNavigateListener = (entityType: string, entityId: string) => void;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

class BackgroundPushManager {
  private worker: Worker | null = null;
  private swRegistration: ServiceWorkerRegistration | null = null;
  private vapidPublicKey = '';
  private seenIds = new Set<string>();
  private stateListeners = new Set<StateListener>();
  private notificationListeners = new Set<NotificationReceivedListener>();
  private navigateListeners = new Set<EntityNavigateListener>();
  private swMessageBound = false;
  private activeUserId: string | null = null;

  private state: PushManagerState = {
    supported: typeof window !== 'undefined' && 'Notification' in window,
    permission:
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported',
    swActive: false,
    workerRunning: false,
    pushSubscribed: false,
    subscriptionsCount: 0,
    preferences: { ...DEFAULT_PUSH_PREFERENCES },
    lastCheckedAt: null,
    lastDispatched: null,
    busy: false,
    error: null,
  };

  getState(): PushManagerState {
    return this.state;
  }

  subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onNotificationReceived(listener: NotificationReceivedListener): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  }

  onNavigateToEntity(listener: EntityNavigateListener): () => void {
    this.navigateListeners.add(listener);
    return () => {
      this.navigateListeners.delete(listener);
    };
  }

  private setState(patch: Partial<PushManagerState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.stateListeners) {
      listener(this.state);
    }
  }

  private bindServiceWorkerClickListener(): void {
    if (this.swMessageBound || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    this.swMessageBound = true;
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'PUSH_NOTIFICATION_CLICK') {
        const entityType = String(msg.entity_type || '');
        const entityId = String(msg.entity_id || '');
        for (const listener of this.navigateListeners) {
          listener(entityType, entityId);
        }
      }
    });
  }

  private async ensureServiceWorker(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return null;
    }
    this.bindServiceWorkerClickListener();
    try {
      const reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
      this.swRegistration = reg;
      this.setState({ swActive: Boolean(reg.active || reg.installing || reg.waiting) });
      return reg;
    } catch {
      this.setState({ swActive: false });
      return null;
    }
  }

  private ensureWebWorker(): Worker | null {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return null;
    }
    if (this.worker) return this.worker;

    try {
      const worker = new Worker(
        new URL('../workers/pushNotification.worker.ts', import.meta.url),
        { type: 'module' },
      );

      worker.onmessage = (event: MessageEvent) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'READY' || msg.type === 'HEARTBEAT') {
          this.setState({
            workerRunning: true,
            lastCheckedAt: typeof msg.checkedAt === 'string' ? msg.checkedAt : new Date().toISOString(),
            error: null,
          });
          return;
        }

        if (msg.type === 'NEW_NOTIFICATIONS' && Array.isArray(msg.notifications)) {
          this.setState({
            workerRunning: true,
            lastCheckedAt: typeof msg.checkedAt === 'string' ? msg.checkedAt : new Date().toISOString(),
            error: null,
          });
          for (const item of msg.notifications as NotificationItem[]) {
            void this.handleIncomingNotification(item, msg.unreadCount);
          }
          return;
        }

        if (msg.type === 'AUTH_EXPIRED') {
          this.setState({ workerRunning: false });
          return;
        }

        if (msg.type === 'ERROR') {
          this.setState({ error: String(msg.message || 'Erro no Web Worker') });
        }
      };

      worker.onerror = () => {
        this.setState({
          workerRunning: false,
          error: 'Web Worker de notificações pausado.',
        });
      };

      this.worker = worker;
      return worker;
    } catch {
      return null;
    }
  }

  private startWorkerLoop(): void {
    const token = getAccessToken();
    if (!token || !this.state.preferences.push_enabled) {
      this.stopWorkerLoop();
      return;
    }

    const worker = this.ensureWebWorker();
    if (!worker) return;

    worker.postMessage({
      type: 'START',
      token,
      apiBase: `${window.location.origin}/api/v1`,
      pollIntervalMs: this.state.preferences.poll_interval_sec * 1000,
      seenIds: Array.from(this.seenIds),
    });
    this.setState({ workerRunning: true, error: null });
  }

  private stopWorkerLoop(): void {
    if (this.worker) {
      this.worker.postMessage({ type: 'STOP' });
      this.worker.terminate();
      this.worker = null;
    }
    this.setState({ workerRunning: false });
  }

  async initializeForUser(userId: string): Promise<void> {
    if (typeof window === 'undefined') return;
    if (this.activeUserId !== userId) {
      this.seenIds.clear();
      this.activeUserId = userId;
    }

    const permission: BrowserNotificationPermission =
      'Notification' in window ? Notification.permission : 'unsupported';
    this.setState({
      supported: 'Notification' in window,
      permission,
      error: null,
    });

    const [cfg, swReg] = await Promise.all([
      api.getPushConfig().catch(() => null),
      this.ensureServiceWorker(),
    ]);

    if (cfg) {
      this.vapidPublicKey = cfg.vapid_public_key || '';
      const prefs = normalizePushPreferences(cfg.preferences);
      let pushSubscribed = cfg.subscriptions_count > 0;
      if (swReg && 'pushManager' in swReg) {
        try {
          const existingSub = await swReg.pushManager.getSubscription();
          if (existingSub) pushSubscribed = true;
        } catch {
          // ignore
        }
      }
      this.setState({
        preferences: prefs,
        subscriptionsCount: cfg.subscriptions_count,
        pushSubscribed,
      });
    }

    if (this.state.preferences.push_enabled) {
      this.startWorkerLoop();
    } else {
      this.stopWorkerLoop();
    }
  }

  stop(): void {
    this.activeUserId = null;
    this.seenIds.clear();
    this.stopWorkerLoop();
    this.setState({
      lastCheckedAt: null,
      lastDispatched: null,
      error: null,
    });
  }

  async enablePush(): Promise<{ granted: boolean; message: string }> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return {
        granted: false,
        message: 'Este navegador não suporta a API nativa de notificações.',
      };
    }

    this.setState({ busy: true, error: null });
    try {
      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission();
      }
      this.setState({ permission });

      const updated = await api.updatePushPreferences({
        ...this.state.preferences,
        push_enabled: true,
      });
      this.setState({ preferences: normalizePushPreferences(updated.preferences) });

      const swReg = await this.ensureServiceWorker();
      let pushSubscribed = this.state.pushSubscribed;

      // Attempt native browser PushManager subscription with server VAPID key
      if (permission === 'granted' && swReg && 'pushManager' in swReg && this.vapidPublicKey) {
        try {
          let sub = await swReg.pushManager.getSubscription();
          if (!sub) {
            sub = await swReg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(this.vapidPublicKey),
            });
          }
          const json = sub.toJSON();
          if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
            const saved = await api.registerPushSubscription({
              endpoint: json.endpoint,
              keys: {
                p256dh: json.keys.p256dh,
                auth: json.keys.auth,
              },
            });
            pushSubscribed = true;
            this.setState({
              pushSubscribed: true,
              subscriptionsCount: saved.subscriptions_count,
            });
          }
        } catch {
          // Local HTTP or headless preview may not have an external push gateway;
          // Web Worker + ServiceWorker.showNotification still delivers background alerts.
        }
      }

      this.startWorkerLoop();

      if (permission === 'granted') {
        return {
          granted: true,
          message: pushSubscribed
            ? 'Notificações Push (Web Worker + Service Worker) ativadas com sucesso!'
            : 'Monitoramento em segundo plano via Web Worker e alertas do navegador ativados!',
        };
      }
      if (permission === 'denied') {
        return {
          granted: false,
          message:
            'Permissão bloqueada no navegador. Libere notificações nas configurações do site para receber alertas do sistema.',
        };
      }
      return {
        granted: false,
        message: 'Web Worker ativo; autorize o aviso do navegador para exibir alertas fora da aba.',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao ativar notificações push';
      this.setState({ error: message });
      return { granted: false, message };
    } finally {
      this.setState({ busy: false });
    }
  }

  async disablePush(): Promise<void> {
    this.setState({ busy: true, error: null });
    try {
      if (this.swRegistration && 'pushManager' in this.swRegistration) {
        try {
          const sub = await this.swRegistration.pushManager.getSubscription();
          if (sub) {
            const endpoint = sub.endpoint;
            await sub.unsubscribe();
            await api.deletePushSubscription(endpoint).catch(() => undefined);
          }
        } catch {
          // ignore
        }
      }
      const updated = await api.updatePushPreferences({
        ...this.state.preferences,
        push_enabled: false,
      });
      this.setState({
        preferences: normalizePushPreferences(updated.preferences),
        pushSubscribed: false,
        subscriptionsCount: 0,
      });
      this.stopWorkerLoop();
    } finally {
      this.setState({ busy: false });
    }
  }

  async updatePreferences(patch: Partial<PushPreferences>): Promise<PushPreferences> {
    const merged = normalizePushPreferences({ ...this.state.preferences, ...patch });
    this.setState({ preferences: merged, busy: true, error: null });
    try {
      const res = await api.updatePushPreferences(merged);
      const saved = normalizePushPreferences(res.preferences);
      this.setState({ preferences: saved });

      if (saved.push_enabled) {
        if (this.worker) {
          this.worker.postMessage({
            type: 'UPDATE_CONFIG',
            token: getAccessToken() || undefined,
            pollIntervalMs: saved.poll_interval_sec * 1000,
          });
        } else {
          this.startWorkerLoop();
        }
      } else {
        this.stopWorkerLoop();
      }
      return saved;
    } finally {
      this.setState({ busy: false });
    }
  }

  async sendTestNotification(): Promise<NotificationItem> {
    this.setState({ busy: true, error: null });
    try {
      const res = await api.sendTestPushNotification();
      // Dispatch immediately if not already caught by WebSocket
      await this.handleIncomingNotification(res.notification);
      if (this.worker) {
        this.worker.postMessage({ type: 'CHECK_NOW' });
      }
      return res.notification;
    } finally {
      this.setState({ busy: false });
    }
  }

  async handleIncomingNotification(
    notification: NotificationItem,
    unreadCount?: number,
  ): Promise<void> {
    if (!notification?.id) return;
    if (this.seenIds.has(notification.id)) return;

    const shouldNotify = shouldDispatchPushNotification(notification, this.state.preferences, {
      isDocumentHidden: typeof document !== 'undefined' ? document.hidden : false,
      seenIds: this.seenIds,
    });

    this.seenIds.add(notification.id);
    if (this.worker) {
      this.worker.postMessage({ type: 'MARK_SEEN', ids: [notification.id] });
    }

    for (const listener of this.notificationListeners) {
      listener(notification, unreadCount);
    }

    if (!shouldNotify) return;

    const payload = formatPushNotificationPayload(notification);
    this.setState({ lastDispatched: payload });
    await this.showBrowserNotification(payload);
  }

  private async showBrowserNotification(payload: PushNotificationPayload): Promise<void> {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    try {
      // Prefer Service Worker showNotification so it works reliably in background/minimized tabs
      if (this.swRegistration) {
        if (this.swRegistration.active) {
          this.swRegistration.active.postMessage({
            type: 'SHOW_PUSH_NOTIFICATION',
            payload,
          });
          return;
        }
        await this.swRegistration.showNotification(payload.title, {
          body: payload.body,
          tag: payload.tag,
          data: {
            url: payload.url,
            entity_type: payload.entity_type,
            entity_id: payload.entity_id,
            notification_id: payload.id,
          },
        });
        return;
      }

      // Direct Notification API fallback when Service Worker is not yet active
      const nativeNotif = new Notification(payload.title, {
        body: payload.body,
        tag: payload.tag,
      });
      nativeNotif.onclick = () => {
        window.focus();
        nativeNotif.close();
        for (const listener of this.navigateListeners) {
          listener(payload.entity_type, payload.entity_id);
        }
      };
    } catch {
      // ignore browser notification restrictions
    }
  }
}

export const pushNotificationManager = new BackgroundPushManager();
