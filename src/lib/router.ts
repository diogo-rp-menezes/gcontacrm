export type PublicRouteState = { type: 'share' | 'form'; param: string } | null;

export interface ParsedAppRoute {
  publicRoute: PublicRouteState;
  view: string;
  selectedClientId: string | null;
  selectedRequestId: string | null;
}

const VIEW_TO_SLUG: Record<string, string> = {
  dash: '/painel',
  clients: '/clientes',
  docs: '/cofre',
  reqs: '/solicitacoes',
  cal: '/agenda-fiscal',
  inbox: '/caixa-entrada',
  'fiscal-rules': '/regras-fiscais',
  'native-hub': '/comunicacao',
  settings: '/configuracoes',
  forms: '/formularios',
  types: '/servicos',
  deps: '/departamentos',
  emps: '/equipe',
  aud: '/auditoria',
  not: '/notificacoes',
};

const SLUG_TO_VIEW: Record<string, string> = Object.fromEntries(
  Object.entries(VIEW_TO_SLUG).map(([view, slug]) => [slug.slice(1), view]),
);

export function buildAppPath(view: string, entityId?: string | null): string {
  const base = VIEW_TO_SLUG[view] || '/painel';
  const cleanId = entityId ? String(entityId).trim() : '';
  if (cleanId && (view === 'clients' || view === 'docs' || view === 'reqs')) {
    return `${base}/${encodeURIComponent(cleanId)}`;
  }
  return base;
}

export function parseAppLocation(pathname: string, search = ''): ParsedAppRoute {
  const rawPath = String(pathname || '/').trim();

  if (rawPath.startsWith('/s/')) {
    return {
      publicRoute: { type: 'share', param: decodeURIComponent(rawPath.slice(3)) },
      view: 'dash',
      selectedClientId: null,
      selectedRequestId: null,
    };
  }

  if (rawPath.startsWith('/f/')) {
    return {
      publicRoute: { type: 'form', param: decodeURIComponent(rawPath.slice(3)) },
      view: 'dash',
      selectedClientId: null,
      selectedRequestId: null,
    };
  }

  const params = new URLSearchParams(search || '');
  const openReq = params.get('openRequest');
  const openView = params.get('openView');
  if (openReq) {
    return {
      publicRoute: null,
      view: 'reqs',
      selectedClientId: null,
      selectedRequestId: openReq,
    };
  }
  if (openView && VIEW_TO_SLUG[openView]) {
    return {
      publicRoute: null,
      view: openView,
      selectedClientId: null,
      selectedRequestId: null,
    };
  }

  const segments = rawPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return {
      publicRoute: null,
      view: 'dash',
      selectedClientId: null,
      selectedRequestId: null,
    };
  }

  const first = segments[0].toLowerCase();
  const second = segments[1] ? decodeURIComponent(segments[1]) : null;
  const view = SLUG_TO_VIEW[first] || 'dash';

  return {
    publicRoute: null,
    view,
    selectedClientId: view === 'clients' || view === 'docs' ? second : null,
    selectedRequestId: view === 'reqs' ? second : null,
  };
}
