/* ContaCRM Background Push Notification Service Worker */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function buildSafeUrl(rawUrl, entityType, entityId) {
  const safeId = String(entityId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (entityType === 'request' && safeId) {
    return `/?openRequest=${encodeURIComponent(safeId)}`;
  }
  if (typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
    return rawUrl;
  }
  return '/?openView=not';
}

function showPushPayload(payload) {
  const title = (payload && payload.title) || 'ContaCRM — Nova solicitação';
  const body =
    (payload && payload.body) || 'Há uma nova solicitação ou atualização aguardando atendimento.';
  const entityType = (payload && payload.entity_type) || '';
  const entityId = (payload && payload.entity_id) || '';
  const url = buildSafeUrl(payload && payload.url, entityType, entityId);
  const tag = (payload && payload.tag) || `contacrm-push-${Date.now()}`;

  return self.registration.showNotification(title, {
    body,
    icon: '/pwa-icon.svg',
    badge: '/pwa-icon.svg',
    tag,
    renotify: true,
    requireInteraction: false,
    data: {
      url,
      entity_type: entityType,
      entity_id: entityId,
      notification_id: (payload && payload.id) || '',
    },
    actions:
      entityType === 'request'
        ? [
            { action: 'open', title: 'Abrir Solicitação' },
            { action: 'dismiss', title: 'Dispensar' },
          ]
        : [{ action: 'open', title: 'Visualizar' }],
  });
}

// Native Web Push event (fires even when all browser tabs are minimized or in background)
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }
  event.waitUntil(showPushPayload(payload));
});

// Direct trigger from Dedicated Web Worker / App bridge for guaranteed OS-level notification display
self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'SHOW_PUSH_NOTIFICATION' && msg.payload) {
    event.waitUntil(showPushPayload(msg.payload));
  }
});

// Clicking the OS notification focuses ContaCRM and navigates directly to the request chat
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const data = event.notification.data || {};
  const targetUrl = buildSafeUrl(data.url, data.entity_type, data.entity_id);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({
            type: 'PUSH_NOTIFICATION_CLICK',
            entity_type: data.entity_type || '',
            entity_id: data.entity_id || '',
            notification_id: data.notification_id || '',
            url: targetUrl,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
