import { queryCache } from './queryCache';
import {
  AuditLog,
  Me,
  TaxRegime,
  AuditLogsQueryParams,
  AuditLogsResponse,
  BulkDocumentReviewPayload,
  BulkDocumentReviewResult,
  BulkEmailResendResult,
  BulkEmailSendPayload,
  BulkEmailSendResult,
  BulkFormSubmissionsTriagePayload,
  BulkFormSubmissionsTriageResult,
  BulkObligationsPayload,
  BulkObligationsResult,
  BulkRequestsUpdatePayload,
  BulkRequestsUpdateResult,
  Client,
  ClientAssignment,
  ClientDashboardData,
  ClientHealthSummary,
  ClientImportBatch,
  ClientNote,
  ClientNoteCategory,
  ClientOnboardingDetail,
  ClientOnboardingStep,
  ClientOverview360,
  ClientPermission,
  CsvImportPreviewResponse,
  CsvImportResult,
  OnboardingHubResponse,
  OnboardingStepCategory,
  OnboardingStepStatus,
  ConvertSubmissionToRequestPayload,
  ConvertSubmissionToRequestResult,
  CrmDocument,
  CrmRequest,
  DashboardData,
  DemoAccount,
  Department,
  DocumentCategory,
  DocumentExtractTestResult,
  DocumentModel,
  DocumentPendency,
  DocumentPendencyStatus,
  DocumentReviewPayload,
  DocumentReviewStatus,
  DocumentShare,
  DocumentShareDetail,
  SharesHubResponse,
  EmailTemplate,
  EmailTemplateCategory,
  EmailTemplatePayload,
  Employee,
  EmployeeOverview,
  EmployeeReassignPayload,
  EmployeeReassignResult,
  FiscalTask,
  FormSubmission,
  FormSubmissionTriagePayload,
  FormSubmissionTriageStatus,
  NativeDiagnosticsResult,
  NativeForm,
  NativeFormQuestion,
  NativeHubOverview,
  NotificationBulkAction,
  NotificationHubSummary,
  NotificationItem,
  Obligation,
  ObligationReminder,
  ObligationTemplate,
  SmartInboxItem,
  OfficeConfig,
  OutboxEmail,
  Partner,
  PublicShareRoomData,
  PushConfigResponse,
  RequestAttachment,
  RequestMessage,
  RequestStatus,
  RequestType,
  RequestTypeOverview,
  SecuritySessionsResponse,
  ShareRole,
  UserProfile,
  UserSecurityProfile,
  VaultProvisionPreview,
} from '../types/crm';

const ACCESS_KEY = 'contacrm_access_token';
const REFRESH_KEY = 'contacrm_refresh_token';
const ACTIVE_EMAIL_KEY = 'contacrm_active_email';

export class ApiError extends Error {
  status: number;
  type: string;
  detail: string;

  constructor(status: number, type: string, title: string, detail: string) {
    super(detail || title);
    this.status = status;
    this.type = type;
    this.detail = detail || title;
  }
}

export function getAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}

export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

export function getActiveUserEmail(): string | null {
  return localStorage.getItem(ACTIVE_EMAIL_KEY);
}

export function setActiveUserEmail(email: string | null) {
  if (email && email.trim()) {
    localStorage.setItem(ACTIVE_EMAIL_KEY, email.trim().toLowerCase());
  }
}

export function setAuthTokens(access: string, refresh: string, email?: string) {
  if (access) localStorage.setItem(ACCESS_KEY, access);
  if (refresh) localStorage.setItem(REFRESH_KEY, refresh);
  if (email) setActiveUserEmail(email);
}

export function clearAuthTokens(clearEmail = false) {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  if (clearEmail) {
    localStorage.removeItem(ACTIVE_EMAIL_KEY);
  }
  queryCache.clear();
}

type AuthExpiredListener = (reason?: string) => void;
const authExpiredListeners = new Set<AuthExpiredListener>();

export function onAuthExpired(listener: AuthExpiredListener): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

export function notifyAuthExpired(reason?: string): void {
  for (const listener of authExpiredListeners) {
    try {
      listener(reason);
    } catch {
      // isolate subscriber errors
    }
  }
}

let activeRecoveryPromise: Promise<boolean> | null = null;

function isPublicOrAuthEndpoint(path: string): boolean {
  return (
    path.startsWith('/auth/') ||
    path.startsWith('/public/')
  );
}

async function recoverSessionSingleton(): Promise<boolean> {
  if (activeRecoveryPromise) {
    return activeRecoveryPromise;
  }

  activeRecoveryPromise = (async () => {
    try {
      const currentRefresh = getRefreshToken();
      if (!currentRefresh) {
        return false;
      }
      const refreshRes = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: currentRefresh }),
      });
      if (refreshRes.ok) {
        const data = await refreshRes.json();
        if (data.access_token && data.refresh_token) {
          setAuthTokens(data.access_token, data.refresh_token, data.user?.email);
          return true;
        }
      }
      return false;
    } catch {
      return false;
    } finally {
      activeRecoveryPromise = null;
    }
  })();

  return activeRecoveryPromise;
}

export function refreshAuthSession(): Promise<boolean> {
  return recoverSessionSingleton();
}

async function rawRequest<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  if (!getAccessToken() && retry && !isPublicOrAuthEndpoint(path)) {
    await recoverSessionSingleton();
  }

  const headers = new Headers(options.headers || {});
  const token = getAccessToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api/v1${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && !isPublicOrAuthEndpoint(path)) {
    if (retry) {
      const recovered = await recoverSessionSingleton();
      if (recovered && getAccessToken()) {
        const retryHeaders = new Headers(options.headers || {});
        retryHeaders.set('Authorization', `Bearer ${getAccessToken()!}`);
        return rawRequest<T>(path, { ...options, headers: retryHeaders }, false);
      }
    }
    clearAuthTokens(false);
    notifyAuthExpired('Sua sessão foi encerrada. Faça login novamente.');
  }

  if (!res.ok) {
    let errPayload: any = {};
    try {
      errPayload = await res.json();
    } catch {
      errPayload = { title: res.statusText, detail: res.statusText };
    }
    throw new ApiError(
      res.status,
      errPayload.type || 'about:blank',
      errPayload.title || 'Erro na requisição',
      errPayload.detail || errPayload.title || 'Ocorreu um erro inesperado.'
    );
  }

  if (res.status === 204) {
    return undefined as unknown as T;
  }

  return res.json();
}

async function rawList<T>(path: string, options: RequestInit = {}): Promise<T[]> {
  const res = await rawRequest<any>(path, options);
  if (Array.isArray(res)) return res as T[];
  if (res && Array.isArray(res.data)) return res.data as T[];
  if (res && Array.isArray(res.items)) return res.items as T[];
  return [];
}

async function fetchBlobFromEndpoint(
  path: string,
  fallbackName = 'arquivo',
): Promise<{ blob: Blob; contentType: string; filename: string }> {
  if (!getAccessToken()) {
    await recoverSessionSingleton();
  }
  let token = getAccessToken();
  let res = await fetch(`/api/v1${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (res.status === 401) {
    const recovered = await recoverSessionSingleton();
    if (recovered) {
      token = getAccessToken();
      res = await fetch(`/api/v1${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } else {
      clearAuthTokens(false);
      notifyAuthExpired('Sua sessão foi encerrada. Faça login novamente.');
    }
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      'download-error',
      'Erro ao carregar arquivo',
      'Não foi possível carregar a visualização do arquivo.',
    );
  }
  const blob = await res.blob();
  const contentType = (res.headers.get('Content-Type') || blob.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] ? decodeURIComponent(match[1]) : fallbackName;
  return { blob, contentType, filename };
}

async function downloadFileFromEndpoint(path: string, fallbackName: string) {
  const { blob, filename } = await fetchBlobFromEndpoint(path, fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  // --- AUTH & NATIVE SECURITY ---
  getSetupStatus: () =>
    rawRequest<{ needs_setup: boolean; office_name: string; demo_mode: boolean }>(
      '/auth/setup-status',
    ),

  completeInitialSetup: (payload: {
    office_name: string;
    office_email?: string;
    admin_name: string;
    admin_email: string;
    password: string;
  }) =>
    rawRequest<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
      user: Me;
    }>('/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDemoAccounts: () =>
    rawRequest<{
      demo_mode?: boolean;
      accounts: DemoAccount[];
      demo_password?: string | null;
      demo_password_hint: string;
      demo_totp_code: string | null;
    }>('/auth/demo-accounts'),

  login: async (email: string, password?: string, totp_code?: string | boolean) => {
    setActiveUserEmail(email);
    const res = await rawRequest<{
      requires_2fa?: boolean;
      two_factor_required?: boolean;
      pre_auth_token?: string;
      pre_session_token?: string;
      challenge_token?: string;
      access_token?: string;
      refresh_token?: string;
      user: UserProfile;
      totp_hint?: string | null;
      demo_totp_code?: string | null;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        totp_code: typeof totp_code === 'string' ? totp_code : undefined,
        skip_2fa: typeof totp_code === 'boolean' ? totp_code : undefined,
      }),
    });
    if (res.access_token && res.refresh_token) {
      setAuthTokens(res.access_token, res.refresh_token, res.user?.email || email);
    }
    return res;
  },

  loginGoogle: async (email: string, password?: string) => {
    setActiveUserEmail(email);
    const res = await rawRequest<{
      requires_2fa?: boolean;
      two_factor_required?: boolean;
      pre_auth_token?: string;
      pre_session_token?: string;
      challenge_token?: string;
      access_token?: string;
      refresh_token?: string;
      user: UserProfile;
      totp_hint?: string | null;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.access_token && res.refresh_token) {
      setAuthTokens(res.access_token, res.refresh_token, res.user?.email || email);
    }
    return res;
  },

  verify2fa: async (pre_auth_token: string, totp_code: string) => {
    const res = await rawRequest<{ access_token: string; refresh_token: string; user: UserProfile }>(
      '/auth/2fa/verify',
      {
        method: 'POST',
        body: JSON.stringify({
          pre_auth_token,
          pre_session_token: pre_auth_token,
          totp_code,
          code: totp_code,
        }),
      }
    );
    if (res.access_token && res.refresh_token) {
      setAuthTokens(res.access_token, res.refresh_token, res.user?.email);
    }
    return res;
  },

  logout: async () => {
    try {
      await rawRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refresh_token: getRefreshToken() }),
      }, false);
    } finally {
      clearAuthTokens(true);
    }
  },

  getMe: async () => {
    const me = await rawRequest<UserProfile>('/me');
    if (me?.email) setActiveUserEmail(me.email);
    return me;
  },

  getMySecurityProfile: () => rawRequest<UserSecurityProfile>('/me/security'),
  getMySecurity: () => rawRequest<UserSecurityProfile>('/me/security'),

  getMySecuritySessions: () =>
    rawRequest<SecuritySessionsResponse>('/me/security/sessions'),

  revokeMySession: (sessionId: string) =>
    rawRequest<{ ok: boolean; revoked_session_id: string; is_current: boolean }>(
      `/me/security/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' },
    ),

  revokeOtherSessions: () =>
    rawRequest<{ ok: boolean; revoked_count: number }>(
      '/me/security/sessions/revoke-others',
      { method: 'POST' },
    ),

  changeMyPassword: (current_password: string, new_password: string) =>
    rawRequest<{ ok: boolean; revoked_other_sessions?: number }>('/me/security/password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),
  changePassword: (current_password: string, new_password: string) =>
    rawRequest<{ ok: boolean; revoked_other_sessions?: number }>('/me/security/password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  rotateMyTotp: () =>
    rawRequest<{ pending_secret: string; otpauth_uri: string; qr_data_url: string; totp_secret?: string }>('/me/security/2fa/rotate', {
      method: 'POST',
    }),
  rotate2fa: () =>
    rawRequest<{ pending_secret: string; otpauth_uri: string; qr_data_url: string; totp_secret?: string }>('/me/security/2fa/rotate', {
      method: 'POST',
    }),

  confirmMyTotp: (totp_code: string) =>
    rawRequest<{ ok: boolean; totp_enabled: boolean }>('/me/security/2fa/confirm', {
      method: 'POST',
      body: JSON.stringify({ totp_code, code: totp_code }),
    }),
  confirm2fa: (totp_code: string) =>
    rawRequest<{ ok: boolean; totp_enabled: boolean }>('/me/security/2fa/confirm', {
      method: 'POST',
      body: JSON.stringify({ totp_code, code: totp_code }),
    }),

  toggleMyTotp: (enabled: boolean) =>
    rawRequest<{ ok: boolean; totp_enabled: boolean }>('/me/security/2fa/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  toggle2fa: (enabled: boolean) =>
    rawRequest<{ ok: boolean; totp_enabled: boolean }>('/me/security/2fa/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  rotateMyIcalToken: () =>
    rawRequest<{ ical_token: string; ical_subscription_url: string; ical_feed_path?: string }>('/me/security/ical-token/rotate', {
      method: 'POST',
    }),
  rotateIcalToken: () =>
    rawRequest<{ ical_token: string; ical_subscription_url: string; ical_feed_path?: string }>('/me/security/ical-token/rotate', {
      method: 'POST',
    }),

  // --- DASHBOARDS ---
  getDashboard: (departmentId?: string | null) =>
    rawRequest<DashboardData>(
      `/dashboard${
        departmentId && departmentId !== 'ALL'
          ? `?department_id=${encodeURIComponent(departmentId)}`
          : ''
      }`,
    ),
  getClientDashboard: (clientId?: string) =>
    rawRequest<ClientDashboardData>(`/client-dashboard${clientId ? `?client_id=${encodeURIComponent(clientId)}` : ''}`),

  // --- CLIENTS ---
  listClients: (params?: { q?: string; status?: string; regime?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    if (params?.regime) qs.set('regime', params.regime);
    const query = qs.toString();
    return queryCache.fetch(
      `clients:list:${query}`,
      () => rawRequest<{ data: Client[]; total: number }>(`/clients${query ? `?${query}` : ''}`),
      { staleTimeMs: 10_000 },
    );
  },

  lookupCnpj: (cnpj: string) =>
    rawRequest<{
      document: string;
      legal_name: string;
      trade_name: string;
      legal_nature: string;
      main_cnae: string;
      secondary_cnaes: string[];
      opened_at: string;
      email: string;
      phone: string;
      company_size: string;
      suggested_tax_regime: TaxRegime;
      status_rfb: string;
      address: {
        street: string;
        number: string;
        complement: string;
        neighborhood: string;
        city: string;
        state: string;
        zip_code: string;
      };
      partners: { name: string; role: string; entry_date: string }[];
      source: 'brasilapi' | 'receitaws';
      cached: boolean;
    }>(`/clients/lookup-cnpj/${encodeURIComponent(cnpj)}`),

  issueDownloadTicket: (resourceType: 'document' | 'request_attachment', resourceId: string) =>
    rawRequest<{ ticket: string; expires_in_seconds: number; expires_at: string }>(
      '/downloads/ticket',
      {
        method: 'POST',
        body: JSON.stringify({ resource_type: resourceType, resource_id: resourceId }),
      },
    ),

  createClient: async (payload: Record<string, any>) => {
    const res = await rawRequest<Client>('/clients', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    queryCache.invalidatePrefix('clients:');
    return res;
  },

  updateClient: async (id: string, payload: Record<string, any>) => {
    const res = await rawRequest<Client>(`/clients/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    queryCache.invalidatePrefix('clients:');
    return res;
  },

  deleteClient: async (id: string) => {
    const res = await rawRequest<void>(`/clients/${id}`, {
      method: 'DELETE',
    });
    queryCache.invalidatePrefix('clients:');
    return res;
  },

  getClientsPortfolioHealth: () =>
    queryCache.fetch(
      'clients:portfolio-health',
      () => rawList<ClientHealthSummary>('/clients/portfolio-health'),
      { staleTimeMs: 15_000 },
    ),

  getClientOverview360: (clientId: string) =>
    rawRequest<ClientOverview360>(`/clients/${clientId}/overview`),

  listClientNotes: (clientId: string) => rawList<ClientNote>(`/clients/${clientId}/notes`),

  createClientNote: (
    clientId: string,
    payload: { content: string; category?: ClientNoteCategory; pinned?: boolean },
  ) =>
    rawRequest<ClientNote>(`/clients/${clientId}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateClientNote: (
    clientId: string,
    noteId: string,
    payload: { content?: string; category?: ClientNoteCategory; pinned?: boolean },
  ) =>
    rawRequest<ClientNote>(`/clients/${clientId}/notes/${noteId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteClientNote: (clientId: string, noteId: string) =>
    rawRequest<void>(`/clients/${clientId}/notes/${noteId}`, {
      method: 'DELETE',
    }),

  listOnboardingClients: () => rawRequest<OnboardingHubResponse>('/onboarding/clients'),

  getClientOnboarding: (clientId: string) =>
    rawRequest<ClientOnboardingDetail>(`/clients/${encodeURIComponent(clientId)}/onboarding`),

  updateOnboardingStep: (
    clientId: string,
    stepId: string,
    payload: {
      status?: OnboardingStepStatus;
      due_date?: string | null;
      note?: string | null;
      owner_department_id?: string | null;
    },
  ) =>
    rawRequest<ClientOnboardingStep>(
      `/clients/${encodeURIComponent(clientId)}/onboarding/steps/${encodeURIComponent(stepId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),

  createOnboardingStep: (
    clientId: string,
    payload: {
      title: string;
      description?: string;
      category?: OnboardingStepCategory;
      required?: boolean;
      due_date?: string | null;
      owner_department_id?: string | null;
    },
  ) =>
    rawRequest<ClientOnboardingStep>(
      `/clients/${encodeURIComponent(clientId)}/onboarding/steps`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  deleteOnboardingStep: (clientId: string, stepId: string) =>
    rawRequest<void>(
      `/clients/${encodeURIComponent(clientId)}/onboarding/steps/${encodeURIComponent(stepId)}`,
      { method: 'DELETE' },
    ),

  applyOnboardingTemplate: (clientId: string) =>
    rawRequest<{ ok: boolean; added_count: number }>(
      `/clients/${encodeURIComponent(clientId)}/onboarding/apply-template`,
      { method: 'POST' },
    ),

  previewClientCsvImport: (csvText: string) =>
    rawRequest<CsvImportPreviewResponse>('/clients/import/preview', {
      method: 'POST',
      body: JSON.stringify({ csv_text: csvText }),
    }),

  importClientsCsv: (payload: {
    csv_text: string;
    filename?: string;
    generate_onboarding?: boolean;
    sync_obligations?: boolean;
  }) =>
    rawRequest<CsvImportResult>('/clients/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listClientImportBatches: () =>
    rawList<ClientImportBatch>('/clients/import/batches'),

  listPartners: (clientId: string) => rawList<Partner>(`/clients/${clientId}/partners`),
  getClientPartners: (clientId: string) => rawList<Partner>(`/clients/${clientId}/partners`),

  addPartner: (clientId: string, payload: Record<string, any>) =>
    rawRequest<Partner>(`/clients/${clientId}/partners`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addClientPartner: (clientId: string, payload: Record<string, any>) =>
    rawRequest<Partner>(`/clients/${clientId}/partners`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deletePartner: (clientId: string, partnerId: string) =>
    rawRequest<void>(`/clients/${clientId}/partners/${partnerId}`, {
      method: 'DELETE',
    }),
  deleteClientPartner: (clientId: string, partnerId: string) =>
    rawRequest<void>(`/clients/${clientId}/partners/${partnerId}`, {
      method: 'DELETE',
    }),

  saveAssignments: (clientId: string, assignments: any[]) =>
    rawRequest<ClientAssignment[]>(`/clients/${clientId}/assignments`, {
      method: 'PUT',
      body: JSON.stringify({ assignments }),
    }),
  updateClientAssignments: (clientId: string, assignments: any[]) =>
    rawRequest<ClientAssignment[]>(`/clients/${clientId}/assignments`, {
      method: 'PUT',
      body: JSON.stringify({ assignments }),
    }),

  getClientPermissions: (clientId: string) => rawRequest<any>(`/clients/${clientId}/permissions`),

  saveClientPermissions: (clientId: string, permissions: any) =>
    rawRequest<any>(`/clients/${clientId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify(Array.isArray(permissions) ? { permissions } : permissions),
    }),
  updateClientPermissions: (clientId: string, permissions: any) =>
    rawRequest<any>(`/clients/${clientId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify(Array.isArray(permissions) ? { permissions } : permissions),
    }),

  // --- DOCUMENTS & NATIVE SHARES ---
  listDocuments: (clientId: string, parentFolderId?: string | null) =>
    rawList<CrmDocument>(
      `/clients/${clientId}/documents${
        parentFolderId !== undefined && parentFolderId !== null
          ? `?parent_folder_id=${encodeURIComponent(parentFolderId)}`
          : ''
      }`
    ),
  getClientDocuments: (clientId: string, parentFolderId?: string | null) =>
    api.listDocuments(clientId, parentFolderId),

  createFolder: (
    clientId: string,
    nameOrPayload: string | { name: string; parent_folder_id?: string | null; client_visible?: boolean },
    parent_id?: string | null,
    visibility?: 'client_visible' | 'internal_only'
  ) => {
    const body =
      typeof nameOrPayload === 'string'
        ? {
            name: nameOrPayload,
            parent_id: parent_id || null,
            parent_folder_id: parent_id || null,
            visibility: visibility || 'client_visible',
            client_visible: (visibility || 'client_visible') === 'client_visible',
          }
        : {
            name: nameOrPayload.name,
            parent_id: nameOrPayload.parent_folder_id || null,
            parent_folder_id: nameOrPayload.parent_folder_id || null,
            client_visible: nameOrPayload.client_visible !== false,
          };
    return rawRequest<CrmDocument>(`/clients/${clientId}/folders`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  bootstrapFolders: (clientId: string) =>
    rawRequest<{ created: CrmDocument[]; all: CrmDocument[] }>(`/clients/${clientId}/folders/bootstrap`, {
      method: 'POST',
    }),

  uploadDocument: (
    clientId: string,
    file: File,
    visibilityOrOpts:
      | 'client_visible'
      | 'internal_only'
      | {
          parent_folder_id?: string | null;
          client_visible?: boolean;
          category?: DocumentCategory;
          competence?: string | null;
          pendency_id?: string | null;
          review_status?: DocumentReviewStatus;
        },
    parent_id?: string | null
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    if (typeof visibilityOrOpts === 'string') {
      fd.append('visibility', visibilityOrOpts);
      fd.append('client_visible', String(visibilityOrOpts === 'client_visible'));
      if (parent_id) {
        fd.append('parent_id', parent_id);
        fd.append('parent_folder_id', parent_id);
      }
    } else {
      const cv = visibilityOrOpts.client_visible !== false;
      fd.append('visibility', cv ? 'client_visible' : 'internal_only');
      fd.append('client_visible', String(cv));
      if (visibilityOrOpts.parent_folder_id) {
        fd.append('parent_id', visibilityOrOpts.parent_folder_id);
        fd.append('parent_folder_id', visibilityOrOpts.parent_folder_id);
      }
      if (visibilityOrOpts.category) {
        fd.append('category', visibilityOrOpts.category);
      }
      if (visibilityOrOpts.competence) {
        fd.append('competence', visibilityOrOpts.competence);
      }
      if (visibilityOrOpts.pendency_id) {
        fd.append('pendency_id', visibilityOrOpts.pendency_id);
      }
      if (visibilityOrOpts.review_status) {
        fd.append('review_status', visibilityOrOpts.review_status);
      }
    }
    return rawRequest<CrmDocument>(`/clients/${clientId}/documents/upload`, {
      method: 'POST',
      body: fd,
    });
  },

  listTriageDocuments: (params?: {
    client_id?: string;
    review_status?: DocumentReviewStatus;
    category?: DocumentCategory;
  }) => {
    const qs = new URLSearchParams();
    if (params?.client_id) qs.set('client_id', params.client_id);
    if (params?.review_status) qs.set('review_status', params.review_status);
    if (params?.category) qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return rawList<CrmDocument>(`/documents/triage${suffix}`);
  },

  reviewDocument: (docId: string, payload: DocumentReviewPayload) =>
    rawRequest<CrmDocument>(`/documents/${docId}/review`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  bulkReviewDocuments: (payload: BulkDocumentReviewPayload) =>
    rawRequest<BulkDocumentReviewResult>('/documents/bulk-review', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listDocumentPendencies: (params?: { client_id?: string; status?: DocumentPendencyStatus }) => {
    const qs = new URLSearchParams();
    if (params?.client_id) qs.set('client_id', params.client_id);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return rawList<DocumentPendency>(`/document-pendencies${suffix}`);
  },

  createDocumentPendency: (payload: {
    client_id: string;
    title: string;
    category?: DocumentCategory;
    competence?: string | null;
    due_date?: string | null;
    note?: string | null;
  }) =>
    rawRequest<DocumentPendency>('/document-pendencies', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDocumentPendency: (
    pendencyId: string,
    payload: {
      status?: DocumentPendencyStatus;
      note?: string | null;
      linked_document_id?: string | null;
    }
  ) =>
    rawRequest<DocumentPendency>(`/document-pendencies/${pendencyId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteDocumentPendency: (pendencyId: string) =>
    rawRequest<void>(`/document-pendencies/${pendencyId}`, {
      method: 'DELETE',
    }),

  setDocumentVisibility: (docId: string, visibility: 'client_visible' | 'internal_only' | boolean) =>
    rawRequest<CrmDocument>(`/documents/${docId}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify(
        typeof visibility === 'boolean'
          ? { client_visible: visibility, visibility: visibility ? 'client_visible' : 'internal_only' }
          : { visibility, client_visible: visibility === 'client_visible' }
      ),
    }),
  updateDocumentVisibility: (
    clientIdOrDocId: string,
    docIdOrVisible: string | boolean,
    maybeVisible?: boolean
  ) => {
    const docId = typeof docIdOrVisible === 'string' ? docIdOrVisible : clientIdOrDocId;
    const clientVisible = typeof docIdOrVisible === 'boolean' ? docIdOrVisible : Boolean(maybeVisible);
    return rawRequest<CrmDocument>(`/documents/${docId}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({
        client_visible: clientVisible,
        visibility: clientVisible ? 'client_visible' : 'internal_only',
      }),
    });
  },

  downloadDocument: (docId: string, filename: string) =>
    downloadFileFromEndpoint(`/documents/${docId}/download`, filename),

  fetchDocumentBlob: (docId: string, fallbackName?: string) =>
    fetchBlobFromEndpoint(`/documents/${encodeURIComponent(docId)}/download`, fallbackName),

  getDocumentDownloadUrl: (docId: string) => {
    const token = getAccessToken();
    return `/api/v1/documents/${encodeURIComponent(docId)}/download${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },

  deleteDocument: (docId: string) =>
    rawRequest<void>(`/documents/${docId}`, {
      method: 'DELETE',
    }),

  getDocumentAuditLogs: (clientId: string) => rawList<AuditLog>(`/clients/${clientId}/document-audit`),
  getClientDocumentAudit: (clientId: string) => rawList<AuditLog>(`/clients/${clientId}/document-audit`),

  listClientShares: (clientId: string) => rawList<DocumentShare>(`/clients/${clientId}/shares`),
  getClientShares: (clientId: string) => rawList<DocumentShare>(`/clients/${clientId}/shares`),

  previewClientShare: (clientId: string, payload: Record<string, any>) =>
    rawRequest<any>(`/clients/${clientId}/shares/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createClientShare: (clientId: string, payload: Record<string, any>) =>
    rawRequest<DocumentShare>(`/clients/${clientId}/shares`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  revokeClientShare: (clientIdOrShareId: string, maybeShareId?: string) => {
    if (maybeShareId) {
      return rawRequest<void>(`/clients/${clientIdOrShareId}/shares/${maybeShareId}`, {
        method: 'DELETE',
      });
    }
    return rawRequest<void>(`/shares/${clientIdOrShareId}`, {
      method: 'DELETE',
    });
  },

  listAllShares: (params?: {
    client_id?: string;
    status?: string;
    role?: string;
    protected?: boolean;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.client_id && params.client_id !== 'ALL') qs.set('client_id', params.client_id);
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params?.role && params.role !== 'ALL') qs.set('role', params.role);
    if (params?.protected) qs.set('protected', 'true');
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return rawRequest<SharesHubResponse>(`/shares${suffix}`);
  },

  getShareDetail: (shareId: string) =>
    rawRequest<DocumentShareDetail>(`/shares/${encodeURIComponent(shareId)}`),

  updateShare: (shareId: string, payload: Record<string, any>) =>
    rawRequest<DocumentShareDetail>(`/shares/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  revokeShareById: (shareId: string) =>
    rawRequest<DocumentShare>(`/shares/${encodeURIComponent(shareId)}/revoke`, {
      method: 'POST',
    }),

  reactivateShare: (shareId: string, expiresDays?: number) =>
    rawRequest<DocumentShare>(`/shares/${encodeURIComponent(shareId)}/reactivate`, {
      method: 'POST',
      body: JSON.stringify(expiresDays ? { expires_days: expiresDays } : {}),
    }),

  bulkRevokeShares: (shareIds: string[]) =>
    rawRequest<{ revoked_count: number; skipped_count: number }>('/shares/bulk-revoke', {
      method: 'POST',
      body: JSON.stringify({ share_ids: shareIds }),
    }),

  getPublicShare: (token: string, passcode?: string) =>
    rawRequest<PublicShareRoomData>(`/public/shares/${encodeURIComponent(token)}`, {
      headers: passcode ? { 'x-share-passcode': passcode } : undefined,
    }),

  getPublicShareDownloadUrl: (token: string, docId: string, passcode?: string) =>
    `/api/v1/public/shares/${encodeURIComponent(token)}/documents/${encodeURIComponent(docId)}/download${
      passcode ? `?passcode=${encodeURIComponent(passcode)}` : ''
    }`,

  uploadPublicShareFile: async (token: string, file: File, passcode?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    return rawRequest<CrmDocument>(`/public/shares/${encodeURIComponent(token)}/upload`, {
      method: 'POST',
      headers: passcode ? { 'x-share-passcode': passcode } : undefined,
      body: fd,
    });
  },

  // --- REQUEST TYPES & REQUESTS ---
  listRequestTypes: () => rawList<RequestType>('/request-types'),
  getRequestTypes: () => rawList<RequestType>('/request-types'),

  createRequestType: (payload: Partial<RequestType>) =>
    rawRequest<RequestType>('/request-types', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRequestType: (id: string, payload: Partial<RequestType>) =>
    rawRequest<RequestType>(`/request-types/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteRequestType: (id: string) =>
    rawRequest<void>(`/request-types/${id}`, {
      method: 'DELETE',
    }),

  getRequestTypeOverview: (id: string) =>
    rawRequest<RequestTypeOverview>(`/request-types/${encodeURIComponent(id)}/overview`),

  duplicateRequestType: (id: string) =>
    rawRequest<RequestType>(`/request-types/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
    }),

  listRequests: (params?: { status?: string; department_id?: string; client_id?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.department_id) qs.set('department_id', params.department_id);
    if (params?.client_id) qs.set('client_id', params.client_id);
    if (params?.q) qs.set('q', params.q);
    const query = qs.toString();
    return rawRequest<{ data: CrmRequest[] }>(`/requests${query ? `?${query}` : ''}`);
  },

  getRequests: async (params?: { status?: string; department_id?: string; client_id?: string; q?: string }) => {
    const res = await api.listRequests(params);
    return Array.isArray(res) ? res : res.data || [];
  },

  downloadRequestsReportPdf: (params?: {
    status?: string;
    department_id?: string;
    client_id?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params?.department_id && params.department_id !== 'ALL') {
      qs.set('department_id', params.department_id);
    }
    if (params?.client_id) qs.set('client_id', params.client_id);
    if (params?.q) qs.set('q', params.q);
    const query = qs.toString();
    const dateSlug = new Date().toISOString().slice(0, 10);
    return downloadFileFromEndpoint(
      `/requests/report.pdf${query ? `?${query}` : ''}`,
      `relatorio-solicitacoes-${dateSlug}.pdf`
    );
  },

  getRequest: (id: string) => rawRequest<CrmRequest>(`/requests/${id}`),

  createRequest: (payload: Record<string, any>, idempotencyKey?: string) =>
    rawRequest<CrmRequest>('/requests', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify(payload),
    }),

  updateRequest: (id: string, payload: Record<string, any>) =>
    rawRequest<CrmRequest>(`/requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  bulkUpdateRequests: (payload: BulkRequestsUpdatePayload) =>
    rawRequest<BulkRequestsUpdateResult>('/requests/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadAttachment: (requestId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return rawRequest<RequestAttachment>(`/requests/${requestId}/attachments`, {
      method: 'POST',
      body: fd,
    });
  },
  uploadRequestAttachment: (requestId: string, file: File) => api.uploadAttachment(requestId, file),

  downloadAttachment: (requestId: string, attachmentId: string, filename: string) =>
    downloadFileFromEndpoint(`/requests/${requestId}/attachments/${attachmentId}/download`, filename),

  fetchAttachmentBlob: (requestId: string, attachmentId: string, fallbackName?: string) =>
    fetchBlobFromEndpoint(
      `/requests/${encodeURIComponent(requestId)}/attachments/${encodeURIComponent(attachmentId)}/download`,
      fallbackName,
    ),

  getRequestAttachmentDownloadUrl: (requestId: string, attachmentId: string) => {
    const token = getAccessToken();
    return `/api/v1/requests/${encodeURIComponent(requestId)}/attachments/${encodeURIComponent(attachmentId)}/download${
      token ? `?token=${encodeURIComponent(token)}` : ''
    }`;
  },

  listMessages: (requestId: string) => rawList<RequestMessage>(`/requests/${requestId}/messages`),
  getRequestMessages: (requestId: string) => rawList<RequestMessage>(`/requests/${requestId}/messages`),

  sendMessage: (requestId: string, bodyOrPayload: string | { body: string; is_internal?: boolean }, is_internal = false) =>
    rawRequest<RequestMessage>(`/requests/${requestId}/messages`, {
      method: 'POST',
      body: JSON.stringify(
        typeof bodyOrPayload === 'string'
          ? { body: bodyOrPayload, is_internal }
          : { body: bodyOrPayload.body, is_internal: Boolean(bodyOrPayload.is_internal) }
      ),
    }),
  sendRequestMessage: (requestId: string, bodyOrPayload: string | { body: string; is_internal?: boolean }, is_internal = false) =>
    api.sendMessage(requestId, bodyOrPayload, is_internal),

  submitRequestForm: (requestId: string, answers: Record<string, any>) =>
    rawRequest<FormSubmission>(`/requests/${requestId}/form-submissions`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    }),

  // --- NATIVE WEBRTC MEETINGS ---
  scheduleRequestMeeting: (requestId: string, payload: Record<string, any>) =>
    rawRequest<CrmRequest>(`/requests/${requestId}/meeting`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRequestMeetingIce: (requestId: string) =>
    rawRequest<{ room_id: string; protocol: string; subject: string; ice_servers: RTCIceServer[] }>(
      `/requests/${requestId}/meeting/ice`
    ),

  downloadRequestMeetingIcs: (requestId: string, protocol = 'reuniao') =>
    downloadFileFromEndpoint(`/requests/${requestId}/meeting.ics`, `reuniao-${protocol}.ics`),

  cancelRequestMeeting: (requestId: string) =>
    rawRequest<CrmRequest>(`/requests/${requestId}/meeting`, {
      method: 'DELETE',
    }),

  // --- DEPARTMENTS & EMPLOYEES ---
  listDepartments: () => rawList<Department>('/departments'),

  getDepartmentOverview: (id: string) =>
    rawRequest<import('../types/crm').DepartmentOverview>(`/departments/${id}/overview`),

  createDepartment: (payload: {
    code?: string;
    name: string;
    description?: string;
    color?: import('../types/crm').DepartmentColorKey;
    sla_target_pct?: number;
    manager_id?: string | null;
  }) =>
    rawRequest<Department>('/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDepartment: (
    id: string,
    payload: {
      code?: string;
      name?: string;
      description?: string;
      color?: import('../types/crm').DepartmentColorKey;
      sla_target_pct?: number;
      manager_id?: string | null;
      active?: boolean;
    },
  ) =>
    rawRequest<Department>(`/departments/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteDepartment: (id: string) =>
    rawRequest<{ archived?: boolean; department?: Department } | void>(`/departments/${id}`, {
      method: 'DELETE',
    }),

  listEmployees: () => rawList<Employee>('/employees'),

  createEmployee: (payload: Record<string, any>) =>
    rawRequest<Employee>('/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEmployee: (id: string, payload: Record<string, any>) =>
    rawRequest<Employee>(`/employees/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  resetEmployeePassword: (id: string, new_password?: string) =>
    rawRequest<{ ok: boolean; temporary_password: string }>(`/employees/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ new_password }),
    }),

  getEmployeeOverview: (id: string) =>
    rawRequest<EmployeeOverview>(`/employees/${encodeURIComponent(id)}/overview`),

  reassignEmployeeWorkload: (id: string, payload: EmployeeReassignPayload) =>
    rawRequest<EmployeeReassignResult>(`/employees/${encodeURIComponent(id)}/reassign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // --- FISCAL CALENDAR, OBLIGATIONS & TASKS ---
  listObligations: (competence?: string, client_id?: string, due_month?: string) => {
    const qs = new URLSearchParams();
    if (competence) qs.set('competence', competence);
    if (client_id) qs.set('client_id', client_id);
    if (due_month) qs.set('due_month', due_month);
    const query = qs.toString();
    return rawList<Obligation>(`/obligations${query ? `?${query}` : ''}`);
  },

  generateObligations: (competence: string) =>
    rawRequest<{
      competence: string;
      created: number;
      reminders_created?: number;
      tasks_created: number;
    }>('/obligations/generate', {
      method: 'POST',
      body: JSON.stringify({ competence }),
    }),

  updateObligationStatus: (id: string, status: 'pending' | 'done' | 'delivered' | 'late') =>
    rawRequest<Obligation>(`/obligations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  createSingleObligation: (formData: FormData) =>
    rawRequest<{ data: Obligation[]; created_count: number }>('/obligations/single', {
      method: 'POST',
      body: formData,
    }),

  executeObligation: (id: string, formData: FormData) =>
    rawRequest<Obligation>(`/obligations/${id}/execute`, {
      method: 'POST',
      body: formData,
    }),

  confirmObligationPayment: (id: string, formData: FormData) =>
    rawRequest<Obligation>(`/obligations/${id}/client-payment`, {
      method: 'POST',
      body: formData,
    }),

  // --- DOCUMENT MODELS & SMART INBOX (FASE 2) ---
  listDocumentModels: () => rawList<DocumentModel>('/document-models'),

  createDocumentModel: (payload: Record<string, any>) =>
    rawRequest<DocumentModel>('/document-models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDocumentModel: (id: string, payload: Record<string, any>) =>
    rawRequest<DocumentModel>(`/document-models/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteDocumentModel: (id: string) =>
    rawRequest<void>(`/document-models/${id}`, {
      method: 'DELETE',
    }),

  uploadDocumentModelSample: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return rawRequest<DocumentModel>(`/document-models/${id}/sample`, {
      method: 'POST',
      body: fd,
    });
  },

  fetchDocumentModelSampleBlob: async (id: string): Promise<Blob> => {
    const token = getAccessToken();
    const res = await fetch(`/api/v1/document-models/${id}/sample`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Arquivo de exemplo indisponível.');
    return res.blob();
  },

  testExtractDocumentModel: (file: File | null, draftModel?: Record<string, any>, modelId?: string) => {
    const fd = new FormData();
    if (file) fd.append('file', file);
    if (modelId) fd.append('model_id', modelId);
    if (draftModel) {
      fd.append('draft_model_json', JSON.stringify(draftModel));
    }
    return rawRequest<DocumentExtractTestResult>('/document-models/test-extract', {
      method: 'POST',
      body: fd,
    });
  },

  listSmartInbox: (status?: string) =>
    rawList<SmartInboxItem>(`/smart-inbox${status ? `?status=${encodeURIComponent(status)}` : ''}`),

  uploadSmartInboxBatch: (files: File[]) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    return rawRequest<{ batch_id: string; count: number; data: SmartInboxItem[] }>('/smart-inbox/upload', {
      method: 'POST',
      body: fd,
    });
  },

  updateSmartInboxItem: (id: string, payload: Record<string, any>) =>
    rawRequest<SmartInboxItem>(`/smart-inbox/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  approveSmartInboxItem: (
    id: string,
    options?: { notify_email?: boolean; notify_whatsapp?: boolean },
  ) =>
    rawRequest<SmartInboxItem & { external_delivery?: Record<string, unknown> }>(
      `/smart-inbox/${id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(options || {}),
      },
    ),

  approveSmartInboxBatch: (
    item_ids: string[],
    options?: { notify_email?: boolean; notify_whatsapp?: boolean },
  ) =>
    rawRequest<{
      approved_count: number;
      skipped_count: number;
      email_dispatched?: number;
      whatsapp_dispatched?: number;
      approved: SmartInboxItem[];
      skipped: Array<{ id: string; reason: string }>;
    }>('/smart-inbox/approve-batch', {
      method: 'POST',
      body: JSON.stringify({ item_ids, ...(options || {}) }),
    }),

  deleteSmartInboxItem: (id: string) =>
    rawRequest<void>(`/smart-inbox/${id}`, {
      method: 'DELETE',
    }),

  bulkUpdateObligations: (payload: BulkObligationsPayload) =>
    rawRequest<BulkObligationsResult>('/obligations/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  downloadObligationsIcs: (competence?: string) =>
    downloadFileFromEndpoint(
      `/obligations/export.ics${competence ? `?competence=${encodeURIComponent(competence)}` : ''}`,
      `agenda-fiscal-${competence || 'contacrm'}.ics`
    ),

  listObligationTemplates: () => rawList<ObligationTemplate>('/obligation-templates'),

  createObligationTemplate: (payload: Record<string, any>) =>
    rawRequest<ObligationTemplate>('/obligation-templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateObligationTemplate: (id: string, payload: Record<string, any>) =>
    rawRequest<ObligationTemplate>(`/obligation-templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteObligationTemplate: (id: string) =>
    rawRequest<void>(`/obligation-templates/${id}`, {
      method: 'DELETE',
    }),

  listObligationReminders: () => rawList<ObligationReminder>('/obligation-reminders'),

  runFiscalAutomations: (reference_date?: string) =>
    rawRequest<{
      reference_date: string;
      obligations_scanned: number;
      reminders_dispatched: number;
      tasks_created: number;
    }>('/obligations/run-automations', {
      method: 'POST',
      body: JSON.stringify({ reference_date }),
    }),

  sendManualReminder: (obligationId: string, channel: 'email' | 'in_app' | 'whatsapp', message?: string) =>
    rawRequest<ObligationReminder>(`/obligations/${obligationId}/reminders`, {
      method: 'POST',
      body: JSON.stringify({ channel, message }),
    }),

  listFiscalTasks: () => rawList<FiscalTask>('/fiscal-tasks'),

  createFiscalTask: (payload: Record<string, any>) =>
    rawRequest<FiscalTask>('/fiscal-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFiscalTask: (id: string, payload: Record<string, any>) =>
    rawRequest<FiscalTask>(`/fiscal-tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteFiscalTask: (id: string) =>
    rawRequest<void>(`/fiscal-tasks/${id}`, {
      method: 'DELETE',
    }),

  downloadFiscalTasksIcs: () => downloadFileFromEndpoint('/fiscal-tasks/export.ics', 'tarefas-fiscais-vtodo.ics'),

  downloadFiscalTasksCsv: () => downloadFileFromEndpoint('/fiscal-tasks/export.csv', 'tarefas-fiscais.csv'),

  // --- NOTIFICATIONS & AUDIT ---
  listNotifications: (opts?: { includeArchived?: boolean; limit?: number }) => {
    const params = new URLSearchParams();
    if (opts?.includeArchived) params.set('include_archived', '1');
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return rawList<NotificationItem>(qs ? `/notifications?${qs}` : '/notifications');
  },

  listNotificationsWithSummary: (opts?: { includeArchived?: boolean; limit?: number }) => {
    const params = new URLSearchParams();
    if (opts?.includeArchived) params.set('include_archived', '1');
    params.set('limit', String(opts?.limit ?? 200));
    return rawRequest<{
      data: NotificationItem[];
      unread_count: number;
      summary: NotificationHubSummary;
    }>(`/notifications?${params.toString()}`);
  },

  markNotificationRead: (id: string) =>
    rawRequest<{ id: string; read_at: string }>(`/notifications/${id}/read`, {
      method: 'POST',
    }),

  markNotificationUnread: (id: string) =>
    rawRequest<{ id: string; read_at: null }>(`/notifications/${id}/unread`, {
      method: 'POST',
    }),

  archiveNotification: (id: string) =>
    rawRequest<{ id: string; archived_at: string }>(`/notifications/${id}/archive`, {
      method: 'POST',
    }),

  unarchiveNotification: (id: string) =>
    rawRequest<{ id: string; archived_at: null }>(`/notifications/${id}/unarchive`, {
      method: 'POST',
    }),

  deleteNotification: (id: string) =>
    rawRequest<void>(`/notifications/${id}`, {
      method: 'DELETE',
    }),

  markAllNotificationsRead: () =>
    rawRequest<{ read_at: string; affected_count: number }>('/notifications/read-all', {
      method: 'POST',
    }),

  clearReadNotifications: () =>
    rawRequest<{ archived_at: string; affected_count: number }>('/notifications/clear-read', {
      method: 'POST',
    }),

  bulkNotificationsAction: (ids: string[], action: NotificationBulkAction) =>
    rawRequest<{
      action: NotificationBulkAction;
      requested_count: number;
      affected_count: number;
      unread_count: number;
    }>('/notifications/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids, action }),
    }),

  getPushConfig: () => rawRequest<PushConfigResponse>('/push/config'),

  updatePushPreferences: (preferences: Partial<PushConfigResponse['preferences']>) =>
    rawRequest<{ preferences: PushConfigResponse['preferences']; updated_at: string }>(
      '/push/preferences',
      {
        method: 'PUT',
        body: JSON.stringify(preferences),
      },
    ),

  registerPushSubscription: (payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) =>
    rawRequest<{ ok: boolean; endpoint: string; subscriptions_count: number; updated_at: string }>(
      '/push/subscriptions',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  deletePushSubscription: (endpoint?: string) =>
    rawRequest<{ ok: boolean; subscriptions_count: number }>('/push/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    }),

  sendTestPushNotification: () =>
    rawRequest<{ ok: boolean; notification: NotificationItem }>('/push/test', {
      method: 'POST',
    }),

  listAuditLogs: () => rawList<AuditLog>('/audit-logs'),

  queryAuditLogs: (params: AuditLogsQueryParams = {}) => {
    const qs = new URLSearchParams();
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.actor_user_id) qs.set('actor_user_id', params.actor_user_id);
    if (params.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params.entity_type && params.entity_type !== 'ALL') qs.set('entity_type', params.entity_type);
    if (params.action && params.action !== 'ALL') qs.set('action', params.action);
    if (params.severity && params.severity !== 'ALL') qs.set('severity', params.severity);
    if (params.date_from) qs.set('date_from', params.date_from);
    if (params.date_to) qs.set('date_to', params.date_to);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return rawRequest<AuditLogsResponse>(`/audit-logs${suffix}`);
  },

  getAuditLog: (id: string) => rawRequest<AuditLog>(`/audit-logs/${id}`),

  exportAuditLogs: async (params: AuditLogsQueryParams, format: 'csv' | 'json') => {
    const qs = new URLSearchParams();
    qs.set('format', format);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.actor_user_id) qs.set('actor_user_id', params.actor_user_id);
    if (params.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params.entity_type && params.entity_type !== 'ALL') qs.set('entity_type', params.entity_type);
    if (params.action && params.action !== 'ALL') qs.set('action', params.action);
    if (params.severity && params.severity !== 'ALL') qs.set('severity', params.severity);
    if (params.date_from) qs.set('date_from', params.date_from);
    if (params.date_to) qs.set('date_to', params.date_to);

    const token = getAccessToken();
    const res = await fetch(`/api/v1/audit-logs/export?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error('Falha ao exportar registros de auditoria.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const stamp = new Date().toISOString().slice(0, 10);
    a.download = `auditoria-contacrm-${stamp}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // --- NATIVE HUB, OUTBOX & FORMS ---
  getNativeHubOverview: () => rawRequest<NativeHubOverview>('/office/overview'),

  updateOfficeConfig: (
    payload: Partial<OfficeConfig> & {
      smtp_pass?: string;
      whatsapp_api_key?: string;
      whatsapp_access_token?: string;
      rotate_ical_token?: boolean;
    },
  ) =>
    rawRequest<OfficeConfig>('/office/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  testSmtpConfig: (payload: {
    to_email: string;
    smtp_host?: string;
    smtp_port?: number;
    smtp_secure?: boolean;
    smtp_user?: string;
    smtp_pass?: string;
    smtp_from?: string;
  }) =>
    rawRequest<import('../types/crm').SmtpTestResult>('/office/smtp/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testWhatsAppConfig: (payload: {
    to_phone: string;
    message?: string;
    include_test_pdf?: boolean;
    whatsapp_provider?: string;
    whatsapp_base_url?: string;
    whatsapp_instance?: string;
    whatsapp_api_key?: string;
    whatsapp_phone_number_id?: string;
    whatsapp_access_token?: string;
  }) =>
    rawRequest<import('../types/crm').WhatsAppTestResult>('/office/whatsapp/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runNativeDiagnostics: () =>
    rawRequest<NativeDiagnosticsResult>('/office/diagnostics', {
      method: 'POST',
    }),

  previewVaultProvision: () =>
    rawRequest<VaultProvisionPreview>('/office/vault-provision/preview', {
      method: 'POST',
    }),

  executeVaultProvision: (preview = false) =>
    rawRequest<any>(preview ? '/office/vault-provision/preview' : '/office/vault-provision', {
      method: 'POST',
    }),

  listOutboxEmails: () => rawList<OutboxEmail>('/office/outbox'),
  getOutboxEmails: () => rawList<OutboxEmail>('/office/outbox'),

  sendOutboxEmail: (payload: {
    client_id?: string | null;
    obligation_id?: string | null;
    template_id?: string | null;
    category?: EmailTemplateCategory;
    channel?: 'email' | 'whatsapp' | 'both';
    competence?: string;
    to_email?: string;
    to_phone?: string;
    subject: string;
    body: string;
  }) =>
    rawRequest<OutboxEmail & { wa_me_url?: string | null }>('/office/outbox/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bulkSendOutboxEmails: (payload: BulkEmailSendPayload) =>
    rawRequest<BulkEmailSendResult>('/office/outbox/bulk-send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resendOutboxEmail: (id: string) =>
    rawRequest<OutboxEmail>(`/office/outbox/${id}/resend`, {
      method: 'POST',
    }),

  bulkResendOutboxEmails: (emailIds: string[]) =>
    rawRequest<BulkEmailResendResult>('/office/outbox/bulk-resend', {
      method: 'POST',
      body: JSON.stringify({ email_ids: emailIds }),
    }),

  listEmailTemplates: () => rawList<EmailTemplate>('/office/email-templates'),

  createEmailTemplate: (payload: EmailTemplatePayload) =>
    rawRequest<EmailTemplate>('/office/email-templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEmailTemplate: (id: string, payload: Partial<EmailTemplatePayload>) =>
    rawRequest<EmailTemplate>(`/office/email-templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteEmailTemplate: (id: string) =>
    rawRequest<void>(`/office/email-templates/${id}`, {
      method: 'DELETE',
    }),

  listNativeForms: () => rawList<NativeForm>('/forms'),
  getForms: () => rawList<NativeForm>('/forms'),

  createNativeForm: (payload: Record<string, any>) =>
    rawRequest<NativeForm>('/forms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createForm: (payload: Record<string, any>) =>
    rawRequest<NativeForm>('/forms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateNativeForm: (id: string, payload: Record<string, any>) =>
    rawRequest<NativeForm>(`/forms/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  updateForm: (id: string, payload: Record<string, any>) =>
    rawRequest<NativeForm>(`/forms/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  duplicateNativeForm: (id: string) =>
    rawRequest<NativeForm>(`/forms/${id}/duplicate`, {
      method: 'POST',
    }),
  duplicateForm: (id: string) =>
    rawRequest<NativeForm>(`/forms/${id}/duplicate`, {
      method: 'POST',
    }),

  deleteNativeForm: (id: string) =>
    rawRequest<void>(`/forms/${id}`, {
      method: 'DELETE',
    }),
  deleteForm: (id: string) =>
    rawRequest<void>(`/forms/${id}`, {
      method: 'DELETE',
    }),

  listFormSubmissions: (formId: string) => rawList<FormSubmission>(`/forms/${formId}/submissions`),
  getFormSubmissions: (formId: string) => rawList<FormSubmission>(`/forms/${formId}/submissions`),

  listAllFormSubmissions: (filters?: {
    form_id?: string;
    triage_status?: 'ALL' | FormSubmissionTriageStatus;
    client_id?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.form_id && filters.form_id !== 'ALL') qs.set('form_id', filters.form_id);
    if (filters?.triage_status && filters.triage_status !== 'ALL') {
      qs.set('triage_status', filters.triage_status);
    }
    if (filters?.client_id && filters.client_id !== 'ALL') qs.set('client_id', filters.client_id);
    const query = qs.toString();
    return rawList<FormSubmission>(`/form-submissions${query ? `?${query}` : ''}`);
  },

  triageFormSubmission: (submissionId: string, payload: FormSubmissionTriagePayload) =>
    rawRequest<FormSubmission>(`/form-submissions/${submissionId}/triage`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  bulkTriageFormSubmissions: (payload: BulkFormSubmissionsTriagePayload) =>
    rawRequest<BulkFormSubmissionsTriageResult>('/form-submissions/bulk-triage', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  convertSubmissionToRequest: (
    submissionId: string,
    payload: ConvertSubmissionToRequestPayload,
  ) =>
    rawRequest<ConvertSubmissionToRequestResult>(
      `/form-submissions/${submissionId}/convert-to-request`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  getPublicForm: (slug: string) =>
    rawRequest<{
      id: string;
      slug: string;
      title: string;
      description: string;
      department_name: string | null;
      office_name: string;
      questions: NativeFormQuestion[];
    }>(`/public/forms/${encodeURIComponent(slug)}`),

  submitPublicForm: (slug: string, payload: Record<string, any>) =>
    rawRequest<{ id: string; form_id: string; created_at: string }>(`/public/forms/${encodeURIComponent(slug)}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetDemoData: async () => {
    const res = await rawRequest<{ ok: boolean; access_token: string; refresh_token: string }>(
      '/office/demo/reset',
      {
        method: 'POST',
      }
    );
    if (res.access_token && res.refresh_token) {
      setAuthTokens(res.access_token, res.refresh_token);
    }
    return res;
  },
  resetDemoDatabase: async () => {
    const res = await rawRequest<{ ok: boolean; access_token: string; refresh_token: string }>(
      '/office/demo/reset',
      {
        method: 'POST',
      }
    );
    if (res.access_token && res.refresh_token) {
      setAuthTokens(res.access_token, res.refresh_token);
    }
    return res;
  },
};
