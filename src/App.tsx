import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Building2,
  Calendar,
  ClipboardList,
  Clock,
  Eye,
  Filter,
  FolderOpen,
  Home,
  Inbox,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Maximize2,
  Mail,
  Menu,
  Minimize2,
  Moon,
  Search,
  Settings,
  Settings2,
  ShieldCheck,
  Sun,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { queryCache } from './lib/queryCache';
import {
  api,
  clearAuthTokens,
  getAccessToken,
  onAuthExpired,
  setAuthTokens,
} from './lib/api';
import {
  getDefaultDepartmentFilter,
  hasUnrestrictedEmployeeScope,
  isScopedEmployee,
  resolveDefaultStartView,
  resolveThemeIsDark,
  type ThemePreference,
} from './lib/domain';
import { realtimeClient } from './lib/realtime';
import { pushNotificationManager } from './lib/pushManager';
import { buildAppPath, parseAppLocation, type PublicRouteState } from './lib/router';
import {
  Client,
  DemoAccount,
  Department,
  Employee,
  RequestType,
  ServiceRequest,
  UserProfile,
} from './types/crm';
import { LoginView } from './components/LoginView';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { PublicFormRunnerView, PublicShareRoomView } from './components/PublicViews';
import { useIsMobile } from './hooks/useIsMobile';
import { MobileBottomNav } from './components/mobile/MobileBottomNav';
import { MobileBottomSheet } from './components/mobile/MobileBottomSheet';
import {
  AuditComplianceDuotoneIcon,
  ClientPortalDuotoneIcon,
  ContaCrmLogo,
  CorporateCnpjDuotoneIcon,
  FiscalCalendarDuotoneIcon,
  PushAlertsDuotoneIcon,
  QuickRequestDuotoneIcon,
  SlaRadarDuotoneIcon,
  VaultDuotoneIcon,
} from './components/icons/EnterpriseIcons';

const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView })),
);
const ClientsView = lazy(() =>
  import('./components/ClientsView').then((m) => ({ default: m.ClientsView })),
);
const DocumentsView = lazy(() =>
  import('./components/DocumentsView').then((m) => ({ default: m.DocumentsView })),
);
const RequestsView = lazy(() =>
  import('./components/RequestsView').then((m) => ({ default: m.RequestsView })),
);
const MeetingRoomModal = lazy(() =>
  import('./components/MeetingRoomModal').then((m) => ({ default: m.MeetingRoomModal })),
);
const SecurityModal = lazy(() =>
  import('./components/SecurityModal').then((m) => ({ default: m.SecurityModal })),
);
const FiscalCalendarView = lazy(() =>
  import('./components/OperationsViews').then((m) => ({ default: m.FiscalCalendarView })),
);
const SmartInboxView = lazy(() =>
  import('./components/fiscal/SmartInboxView').then((m) => ({ default: m.SmartInboxView })),
);
const FiscalRulesSettingsView = lazy(() =>
  import('./components/fiscal/FiscalRulesSettingsView').then((m) => ({
    default: m.FiscalRulesSettingsView,
  })),
);
const NativeFormsView = lazy(() =>
  import('./components/NativeFormsView').then((m) => ({ default: m.NativeFormsView })),
);
const NativeHubView = lazy(() =>
  import('./components/NativeHubView').then((m) => ({ default: m.NativeHubView })),
);
const OfficeSettingsView = lazy(() =>
  import('./components/OfficeSettingsView').then((m) => ({ default: m.OfficeSettingsView })),
);
const AuditLogsView = lazy(() =>
  import('./components/AuditLogsView').then((m) => ({ default: m.AuditLogsView })),
);
const DepartmentsView = lazy(() =>
  import('./components/DepartmentsHubView').then((m) => ({ default: m.DepartmentsHubView })),
);
const EmployeesView = lazy(() =>
  import('./components/TeamHubView').then((m) => ({ default: m.TeamHubView })),
);
const NotificationsView = lazy(() =>
  import('./components/NotificationsHubView').then((m) => ({ default: m.NotificationsHubView })),
);
const RequestTypesView = lazy(() =>
  import('./components/RequestTypesHubView').then((m) => ({ default: m.RequestTypesHubView })),
);

const VIEW_LABELS: Record<string, string> = {
  dash: 'Painel Operacional',
  clients: 'Carteira de Clientes',
  docs: 'Cofre de Documentos',
  reqs: 'Solicitações e Atendimento',
  cal: 'Agenda Fiscal',
  inbox: 'Caixa de Entrada Inteligente',
  'fiscal-rules': 'Regras Fiscais & Modelos',
  'native-hub': 'Comunicados',
  settings: 'Configurações do Escritório',
  forms: 'Formulários de Coleta',
  types: 'Tipos de Serviço e Prazos',
  deps: 'Departamentos',
  emps: 'Equipe e Colaboradores',
  aud: 'Histórico e Auditoria',
  not: 'Notificações',
};

export default function App() {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [demoPasswordHint, setDemoPasswordHint] = useState<string>('ContaCRM@2026');
  const [demoTotpCode, setDemoTotpCode] = useState<string>('123456');

  const [clients, setClients] = useState<Client[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [requestTypes, setRequestTypes] = useState<RequestType[]>([]);

  const initialRoute =
    typeof window !== 'undefined'
      ? parseAppLocation(window.location.pathname, window.location.search)
      : { publicRoute: null, view: 'dash', selectedClientId: null, selectedRequestId: null };

  const [view, setView] = useState<string>(initialRoute.view);
  const [activeDepartmentFilter, setActiveDepartmentFilter] = useState<string>('ALL');
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
    initialRoute.selectedRequestId,
  );
  const [requestsListResetSignal, setRequestsListResetSignal] = useState<number>(0);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(
    initialRoute.selectedClientId,
  );
  const [activeMeetingRequest, setActiveMeetingRequest] = useState<ServiceRequest | null>(null);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => {
    if (typeof window === 'undefined') return 'light';
    const saved = window.localStorage.getItem('contacrm_theme_preference');
    if (saved === 'light' || saved === 'dark' || saved === 'auto_time') {
      return saved;
    }
    return 'light';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    resolveThemeIsDark(
      typeof window !== 'undefined' &&
        (window.localStorage.getItem('contacrm_theme_preference') as ThemePreference)
        ? (window.localStorage.getItem('contacrm_theme_preference') as ThemePreference)
        : 'light',
    ),
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [securityModalOpen, setSecurityModalOpen] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const [mobileUrgentOnly, setMobileUrgentOnly] = useState<boolean>(false);
  const [openNewRequestSignal, setOpenNewRequestSignal] = useState<number>(0);
  const [mobileActiveRequestId, setMobileActiveRequestId] = useState<string | null>(null);
  const [mobileMenuSheetOpen, setMobileMenuSheetOpen] = useState<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 4000);
  }, []);

  const handleChangeThemePreference = useCallback(
    (nextPref: ThemePreference) => {
      setThemePreference(nextPref);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('contacrm_theme_preference', nextPref);
      }
      setDarkMode(resolveThemeIsDark(nextPref, new Date()));
    },
    [],
  );

  // Public portal routes (/s/:token or /f/:slug) accessible both via URL and in-app preview
  const [publicRoute, setPublicRoute] = useState<PublicRouteState>(initialRoute.publicRoute);

  // Sync browser Back/Forward navigation with SPA view & entity selection
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const parsed = parseAppLocation(window.location.pathname, window.location.search);
      setPublicRoute(parsed.publicRoute);
      setView(parsed.view);
      setSelectedClientId(parsed.selectedClientId);
      setSelectedRequestId(parsed.selectedRequestId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const syncThemeWithClock = () => {
      const nextDark = resolveThemeIsDark(themePreference, new Date());
      setDarkMode(nextDark);
    };
    syncThemeWithClock();
    if (themePreference !== 'auto_time') return;
    const interval = window.setInterval(syncThemeWithClock, 30_000);
    return () => window.clearInterval(interval);
  }, [themePreference]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Global keyboard shortcuts (Ctrl+K / Cmd+K for Quick Search, Alt+key for navigation, Alt+F / Esc for Focus Mode)
  useEffect(() => {
    if (!currentUser || publicRoute) return;
    const isClientRole = currentUser.role === 'client_user';

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();

      // Ctrl+K or Cmd+K: Toggle global quick search palette
      if ((e.ctrlKey || e.metaKey) && key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
        return;
      }

      // Esc: Close Command Palette first, otherwise exit Focus Mode
      if (e.key === 'Escape') {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          return;
        }
        if (focusMode) {
          setFocusMode(false);
          return;
        }
      }

      // Ignore Alt shortcuts while typing inside form inputs/textareas/selects
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.altKey && !e.ctrlKey && !e.metaKey && !isEditing) {
        if (key === 'd') {
          e.preventDefault();
          setFocusMode(false);
          setView('dash');
        } else if (key === 's') {
          e.preventDefault();
          setView('reqs');
        } else if (key === 'c' && !isClientRole) {
          e.preventDefault();
          setFocusMode(false);
          setView('clients');
        } else if (key === 'o') {
          e.preventDefault();
          setView('docs');
        } else if (key === 'a' && !isClientRole) {
          e.preventDefault();
          setFocusMode(false);
          setView('cal');
        } else if (key === 'g' && !isClientRole) {
          e.preventDefault();
          setFocusMode(false);
          setView('native-hub');
        } else if (key === 'f' && (view === 'docs' || view === 'reqs')) {
          e.preventDefault();
          setFocusMode((prev) => !prev);
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [currentUser, publicRoute, commandPaletteOpen, focusMode, view]);

  const loadDemoCatalog = useCallback(async () => {
    try {
      const res = await api.getDemoAccounts();
      setDemoAccounts(res.accounts || []);
      if (res.demo_password || res.demo_password_hint) {
        setDemoPasswordHint((res.demo_password || res.demo_password_hint) as string);
      }
      if (res.demo_totp_code) setDemoTotpCode(res.demo_totp_code);
    } catch {
      // ignore
    }
  }, []);

  const loadReferenceData = useCallback(async (user?: UserProfile | null) => {
    if (user === null) return;
    try {
      const [clRes, deptList, empList, rtList, notList] = await Promise.all([
        api.listClients().catch(() => ({ data: [] as Client[], total: 0 })),
        api.listDepartments().catch(() => [] as Department[]),
        api.listEmployees().catch(() => [] as Employee[]),
        api.listRequestTypes().catch(() => [] as RequestType[]),
        api.listNotifications().catch(() => []),
      ]);
      setClients(clRes.data || []);
      setDepartments(deptList || []);
      setEmployees(empList || []);
      setRequestTypes(rtList || []);
      setUnreadCount(notList.filter((n) => !n.read_at).length);
    } catch {
      // ignore
    }
  }, []);

  const handleAuthenticated = useCallback((user: UserProfile, preserveView = false) => {
    queryCache.clear();
    setCurrentUser(user);
    setActiveDepartmentFilter(getDefaultDepartmentFilter(user));
    const isRootPath =
      typeof window !== 'undefined' &&
      (window.location.pathname === '/' || window.location.pathname === '');
    if (!preserveView || isRootPath) {
      const openMobileInbox =
        typeof window !== 'undefined' &&
        window.innerWidth < 1024 &&
        isRootPath;
      const targetView = openMobileInbox ? 'reqs' : resolveDefaultStartView(user);
      setView(targetView);
      if (typeof window !== 'undefined' && !preserveView) {
        const nextPath = buildAppPath(targetView);
        if (window.location.pathname !== nextPath) {
          window.history.replaceState({}, '', nextPath);
        }
      }
    }
    realtimeClient.connect();
    loadReferenceData(user);
  }, [loadReferenceData]);

  // Keep active department filter automatically aligned with the logged-in employee's department
  useEffect(() => {
    if (!currentUser) {
      setActiveDepartmentFilter('ALL');
      return;
    }
    setActiveDepartmentFilter(getDefaultDepartmentFilter(currentUser));
  }, [currentUser?.user_id, currentUser?.department_id, currentUser?.role]);

  // Restore session once on initial mount if token exists
  useEffect(() => {
    loadDemoCatalog();
    if (getAccessToken()) {
      api
        .getMe()
        .then((user) => handleAuthenticated(user, true))
        .catch(() => clearAuthTokens());
    }
  }, [loadDemoCatalog, handleAuthenticated]);

  // Listen for live WebSocket notifications + Web Worker background push notifications
  useEffect(() => {
    if (!currentUser) {
      pushNotificationManager.stop();
      return;
    }

    void pushNotificationManager.initializeForUser(currentUser.user_id);

    // Handle deep link opened via Service Worker notification click (/?openRequest=... or /?openView=not)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const openReq = params.get('openRequest');
      const openView = params.get('openView');
      if (openReq) {
        setSelectedRequestId(openReq);
        setView('reqs');
        window.history.replaceState({}, '', window.location.pathname);
      } else if (openView === 'not') {
        setView('not');
        window.history.replaceState({}, '', window.location.pathname);
      }
    }

    const unsubWs = realtimeClient.subscribe((msg) => {
      if (msg.type === 'notification:created' || msg.type === 'notification:new') {
        if (msg.notification && typeof msg.notification === 'object') {
          void pushNotificationManager.handleIncomingNotification(msg.notification);
        } else {
          setUnreadCount((c) => c + 1);
        }
      }
    });

    const unsubPushNotif = pushNotificationManager.onNotificationReceived(
      (notification, serverUnreadCount) => {
        if (typeof serverUnreadCount === 'number') {
          setUnreadCount(serverUnreadCount);
        } else {
          setUnreadCount((c) => c + 1);
        }
        const toastEnabled = pushNotificationManager.getState().preferences.in_app_toast_enabled;
        if (
          toastEnabled &&
          typeof document !== 'undefined' &&
          !document.hidden &&
          notification.type !== 'push_test'
        ) {
          showToast(`${notification.title}: ${notification.body}`);
        }
      },
    );

    const unsubPushClick = pushNotificationManager.onNavigateToEntity((entityType, entityId) => {
      setFocusMode(false);
      if (entityType === 'request' && entityId) {
        setSelectedRequestId(entityId);
        setView('reqs');
      } else {
        setView('not');
      }
    });

    const unsubAuthExpired = onAuthExpired((reason) => {
      pushNotificationManager.stop();
      realtimeClient.disconnect();
      clearAuthTokens(false);
      setSecurityModalOpen(false);
      setCurrentUser(null);
      showToast(reason || 'Sua sessão foi encerrada. Faça login novamente.');
    });

    return () => {
      unsubWs();
      unsubPushNotif();
      unsubPushClick();
      unsubAuthExpired();
    };
  }, [currentUser, showToast]);

  const handleQuickSwitchPersona = async (email: string) => {
    if (!email || email === currentUser?.email) return;
    try {
      const loginRes = await api.login(email, demoPasswordHint, true);
      const preToken = loginRes.pre_auth_token || loginRes.pre_session_token;
      if ((loginRes.requires_2fa || loginRes.two_factor_required) && preToken) {
        const verified = await api.verify2fa(preToken, demoTotpCode);
        setAuthTokens(verified.access_token, verified.refresh_token);
        const me = verified.user || (await api.getMe());
        handleAuthenticated(me);
        showToast(`Perfil alternado para ${me.name}.`);
      } else if (loginRes.access_token && loginRes.refresh_token) {
        setAuthTokens(loginRes.access_token, loginRes.refresh_token);
        const me = loginRes.user || (await api.getMe());
        handleAuthenticated(me);
        showToast(`Perfil alternado para ${me.name}.`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível alternar o perfil agora.');
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    pushNotificationManager.stop();
    realtimeClient.disconnect();
    clearAuthTokens();
    setCurrentUser(null);
  };

  const handleNavigate = (nextView: string, entityId?: string) => {
    setMobileMenuOpen(false);
    if (nextView !== 'docs' && nextView !== 'reqs') {
      setFocusMode(false);
    }
    if (nextView === 'reqs' && entityId) {
      setSelectedRequestId(entityId);
    } else if (nextView === 'reqs') {
      setSelectedRequestId(null);
      setRequestsListResetSignal((c) => c + 1);
    } else {
      setSelectedRequestId(null);
    }
    if ((nextView === 'clients' || nextView === 'docs') && entityId) {
      setSelectedClientId(entityId);
    } else if (nextView !== 'clients' && nextView !== 'docs') {
      setSelectedClientId(null);
    }
    setView(nextView);
    if (typeof window !== 'undefined') {
      const targetPath = buildAppPath(nextView, entityId);
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  };

  // Render Public Share Room (/s/:token) or Public Native Form (/f/:slug)
  if (publicRoute) {
    if (publicRoute.type === 'share') {
      return (
        <PublicShareRoomView
          token={publicRoute.param}
          onExitPublic={() => {
            if (window.location.pathname.startsWith('/s/')) {
              window.history.pushState({}, '', '/');
            }
            setPublicRoute(null);
          }}
        />
      );
    }
    return (
      <PublicFormRunnerView
        slug={publicRoute.param}
        onExitPublic={() => {
          if (window.location.pathname.startsWith('/f/')) {
            window.history.pushState({}, '', '/');
          }
          setPublicRoute(null);
        }}
      />
    );
  }

  if (!currentUser) {
    return (
      <>
        <LoginView onLoginSuccess={handleAuthenticated} />
        {toastMsg && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-4 right-4 z-[120] bg-slate-900 border border-slate-700 text-white text-xs font-medium px-4 py-2.5 rounded-lg shadow-xl"
          >
            {toastMsg}
          </div>
        )}
      </>
    );
  }

  const isClient = currentUser.role === 'client_user';

  const navGroups: Array<{
    title?: string;
    items: Array<{ id: string; label: string; icon: React.ReactNode; badge?: number }>;
  }> = isClient
    ? [
        {
          items: [
            { id: 'dash', label: 'Início do Portal', icon: <ClientPortalDuotoneIcon className="w-4 h-4" /> },
            { id: 'reqs', label: 'Minhas Solicitações', icon: <QuickRequestDuotoneIcon className="w-4 h-4" /> },
            { id: 'docs', label: 'Cofre de Documentos', icon: <VaultDuotoneIcon className="w-4 h-4" /> },
            { id: 'not', label: 'Notificações', icon: <PushAlertsDuotoneIcon className="w-4 h-4" />, badge: unreadCount },
          ],
        },
      ]
    : [
        {
          title: 'Operação Diária',
          items: [
            { id: 'dash', label: 'Painel Operacional', icon: <SlaRadarDuotoneIcon className="w-4 h-4" /> },
            { id: 'clients', label: 'Carteira de Clientes', icon: <CorporateCnpjDuotoneIcon className="w-4 h-4" /> },
            { id: 'reqs', label: 'Solicitações', icon: <QuickRequestDuotoneIcon className="w-4 h-4" /> },
            { id: 'cal', label: 'Agenda Fiscal', icon: <FiscalCalendarDuotoneIcon className="w-4 h-4" /> },
            { id: 'inbox', label: 'Caixa de Entrada', icon: <Inbox className="w-4 h-4" /> },
            { id: 'docs', label: 'Cofre de Documentos', icon: <VaultDuotoneIcon className="w-4 h-4" /> },
          ],
        },
        {
          title: 'Comunicação',
          items: [
            { id: 'native-hub', label: 'Comunicados', icon: <Mail className="w-4 h-4" /> },
            { id: 'forms', label: 'Formulários de Coleta', icon: <ClipboardList className="w-4 h-4" /> },
          ],
        },
        {
          title: 'Gestão & Configurações',
          items: [
            { id: 'fiscal-rules', label: 'Regras Fiscais & Modelos', icon: <Settings2 className="w-4 h-4" /> },
            { id: 'types', label: 'Tipos de Serviço', icon: <Layers className="w-4 h-4" /> },
            { id: 'deps', label: 'Departamentos', icon: <Building2 className="w-4 h-4" /> },
            { id: 'emps', label: 'Equipe e CRC', icon: <UserCog className="w-4 h-4" /> },
            { id: 'aud', label: 'Histórico e Auditoria', icon: <AuditComplianceDuotoneIcon className="w-4 h-4" /> },
            ...(currentUser.role === 'admin' || currentUser.is_manager
              ? [{ id: 'settings', label: 'Configurações do Escritório', icon: <Settings className="w-4 h-4" /> }]
              : []),
          ],
        },
      ];

  const navItems = navGroups.flatMap((g) => g.items);

  const sidebarContent = (
    <div className="flex flex-col justify-between h-full">
      <div className="space-y-4">
        {/* Brand */}
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5">
            <ContaCrmLogo className="w-9 h-9 rounded-xl shadow-md shrink-0" />
            <div>
              <div className="font-bold text-base text-white leading-none tracking-tight">ContaCRM</div>
              <div className="text-[10px] text-emerald-400 font-medium mt-0.5">Enterprise Suite</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 1-Click Persona Switcher */}
        {demoAccounts.length > 0 && (
          <div className="px-1 space-y-1.5">
            <label className="block text-[10px] uppercase tracking-wider font-semibold text-slate-400 px-1">
              Alternar Perfil de Acesso
            </label>
            <select
              value={currentUser.email}
              onChange={(e) => handleQuickSwitchPersona(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white font-medium focus:outline-none focus:border-amber-500"
            >
              {demoAccounts.map((acc) => (
                <option key={acc.email} value={acc.email}>
                  {acc.name} ({acc.role === 'client_user' ? 'Portal Cliente' : acc.label || acc.department || acc.role})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Navigation */}
        <nav className="space-y-3 px-1">
          {navGroups.map((group, gIdx) => (
            <div key={group.title || `group-${gIdx}`} className="space-y-1">
              {group.title && (
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                  {group.title}
                </div>
              )}
              {group.items.map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#D97706] text-white shadow-sm'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && item.badge > 0 ? (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 font-mono text-[10px] font-bold">
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      {/* Footer: User Info & Native Security 2FA QR Modal */}
      <div className="pt-3 mt-4 border-t border-slate-800 space-y-2 px-1">
        <div className="px-2">
          <div className="font-bold text-xs text-white truncate">{currentUser.name}</div>
          <div className="text-[11px] text-slate-400 font-mono truncate">{currentUser.email}</div>
        </div>

        <button
          type="button"
          onClick={() => setSecurityModalOpen(true)}
          className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-amber-400 flex items-center gap-2 cursor-pointer"
        >
          <KeyRound className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Segurança e Agenda</span>
        </button>

        <button
          type="button"
          onClick={handleLogout}
          className="w-full px-3 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-800/60 flex items-center gap-2 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Encerrar Sessão
        </button>
      </div>
    </div>
  );

  const isFocusableView = view === 'docs' || view === 'reqs';
  const isFocusActive = focusMode && isFocusableView;
  const isMobileChatOpen =
    isMobile && view === 'reqs' && Boolean(selectedRequestId || mobileActiveRequestId);
  const hideGlobalTopBar = isFocusActive || (isMobile && view === 'reqs');

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar (Hidden in Focus Mode) */}
      {!isFocusActive && (
        <aside className="hidden lg:block w-64 shrink-0 p-3">
          <div className="sticky top-3 h-[calc(100vh-24px)] overflow-y-auto rounded-2xl bg-[#090E1A] border border-slate-800/90 p-3.5 text-slate-100 shadow-2xl">
            {sidebarContent}
          </div>
        </aside>
      )}

      {/* Mobile Sidebar Drawer */}
      {!isFocusActive && mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-slate-950/70 backdrop-blur-sm"
          onClick={(e) => e.target === e.currentTarget && setMobileMenuOpen(false)}
        >
          <aside className="w-72 h-full bg-[#0B132B] p-4 text-slate-100 shadow-2xl overflow-y-auto">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (Hidden in Focus Mode and inside Mobile Requests Shell) */}
        {!hideGlobalTopBar && (
          <header className="sticky top-0 z-30 px-4 sm:px-6 py-3 bg-[#F8FAFC]/90 dark:bg-[#090D16]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
                <span className="text-slate-400 hidden 2xl:inline whitespace-nowrap shrink-0">
                  {isClient ? 'Portal do Cliente' : 'Escritório Contábil'}
                </span>
                <span className="text-slate-300 dark:text-slate-700 hidden 2xl:inline shrink-0">/</span>
                <span className="font-bold text-slate-900 dark:text-white truncate whitespace-nowrap">
                  {VIEW_LABELS[view] || 'ContaCRM'}
                </span>
                {!isClient && !currentUser.is_manager && currentUser.role === 'employee' && (
                  isScopedEmployee(currentUser) ? (
                    <span
                      title="Todas as telas estão filtradas apenas pelos registros vinculados ao seu cadastro de funcionário e departamento."
                      className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-semibold whitespace-nowrap shrink-0"
                    >
                      <Filter className="w-3 h-3 shrink-0" />
                      Filtro: Meu Cadastro{currentUser.department_name ? ` • ${currentUser.department_name}` : ''}
                    </span>
                  ) : currentUser.view_all_scope ? (
                    <span
                      title="Configuração explícita ativa: acesso amplo liberado em todas as telas do escritório."
                      className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300 text-[11px] font-semibold whitespace-nowrap shrink-0"
                    >
                      <Eye className="w-3 h-3 shrink-0" />
                      Visão Geral Liberada
                    </span>
                  ) : null
                )}
                {!isClient && hasUnrestrictedEmployeeScope(currentUser) && departments.length > 0 && (
                  <label
                    title="Filtro automático pelo departamento do funcionário ativo (alterável a qualquer momento)"
                    className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                  >
                    <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <select
                      aria-label="Departamento do filtro automático"
                      value={activeDepartmentFilter}
                      onChange={(e) => setActiveDepartmentFilter(e.target.value)}
                      className="bg-transparent max-w-[195px] truncate text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
                    >
                      <option value="ALL" className="bg-white dark:bg-slate-900">
                        Todos os Departamentos
                      </option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id} className="bg-white dark:bg-slate-900">
                          {d.name}
                          {d.id === currentUser.department_id ? ' (Meu Depto)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                title="Busca rápida global entre solicitações, clientes e telas (Atalho: Ctrl+K)"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="hidden xl:inline">Busca rápida...</span>
                <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  Ctrl+K
                </kbd>
              </button>

              {isFocusableView && (
                <button
                  type="button"
                  onClick={() => setFocusMode(true)}
                  title="Ocultar barra lateral e barra superior para leitura focada (Atalho: Alt+F)"
                  className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Modo Foco</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleNavigate('not')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5 text-amber-600" />
                <span>{unreadCount}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextOrder: Record<ThemePreference, ThemePreference> = {
                    light: 'dark',
                    dark: 'auto_time',
                    auto_time: 'light',
                  };
                  const next = nextOrder[themePreference];
                  handleChangeThemePreference(next);
                  showToast(
                    next === 'auto_time'
                      ? 'Tema automático ativado (baseado no horário do sistema operacional)'
                      : next === 'dark'
                        ? 'Tema escuro ativado'
                        : 'Tema claro ativado',
                  );
                }}
                title="Alternar entre Tema Claro, Escuro e Automático pelo Horário do Sistema"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {themePreference === 'auto_time' ? (
                  <Clock className="w-3.5 h-3.5 text-emerald-500" />
                ) : darkMode ? (
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Moon className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {themePreference === 'auto_time'
                    ? `Auto (${darkMode ? 'Noite' : 'Dia'})`
                    : darkMode
                      ? 'Escuro'
                      : 'Claro'}
                </span>
              </button>
            </div>
          </header>
        )}

        {/* Discreet Floating Exit Focus Button when Top Bar & Sidebar are hidden */}
        {isFocusActive && (
          <div className="fixed bottom-4 left-4 z-40">
            <button
              type="button"
              onClick={() => setFocusMode(false)}
              title="Restaurar barra lateral e barra superior (Atalho: Esc)"
              className="px-3.5 py-2 rounded-xl bg-slate-900/95 dark:bg-slate-800/95 hover:bg-slate-800 text-white border border-amber-500/40 text-xs font-semibold shadow-xl flex items-center gap-2 cursor-pointer backdrop-blur-md"
            >
              <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
              <span>Sair do Modo Foco (Esc)</span>
            </button>
          </div>
        )}

        {toastMsg && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-4 right-4 z-[120] px-4 py-2.5 rounded-xl bg-slate-900 text-white border border-amber-500/40 text-xs font-semibold shadow-2xl"
          >
            {toastMsg}
          </div>
        )}

        <main
          className={`flex-1 p-4 sm:p-6 w-full mx-auto transition-all ${
            isFocusActive
              ? 'max-w-[1600px] sm:py-8 sm:px-10'
              : `max-w-[1400px] ${isMobile && !isMobileChatOpen ? 'pb-24' : ''}`
          }`}
        >
          <Suspense
            fallback={
              <div className="flex items-center justify-center py-20 text-xs font-medium text-slate-400">
                Carregando módulo...
              </div>
            }
          >
          {view === 'dash' && (
            <DashboardView
              user={currentUser}
              requestTypes={requestTypes}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              onNavigate={handleNavigate}
              onSelectRequest={(reqId) => handleNavigate('reqs', reqId)}
              onToast={showToast}
            />
          )}

          {view === 'clients' && !isClient && (
            <ClientsView
              user={currentUser}
              clients={clients}
              departments={departments}
              employees={employees}
              requestTypes={requestTypes}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              initialClientId={selectedClientId}
              onOpenRequest={(reqId) => handleNavigate('reqs', reqId)}
              onOpenVault={(clientId) => handleNavigate('docs', clientId)}
              onOpenCalendar={() => handleNavigate('cal')}
              onRefresh={async () => {
                await Promise.all([loadReferenceData(), loadDemoCatalog()]);
              }}
              onToast={showToast}
            />
          )}

          {view === 'docs' && (
            <DocumentsView
              user={currentUser}
              clients={clients}
              initialClientId={selectedClientId}
              focusMode={isFocusActive}
              onToggleFocusMode={() => setFocusMode((f) => !f)}
              onToast={showToast}
              onOpenPublicShare={(token) => setPublicRoute({ type: 'share', param: token })}
            />
          )}

          {view === 'reqs' && (
            <RequestsView
              user={currentUser}
              clients={clients}
              departments={departments}
              employees={employees}
              requestTypes={requestTypes}
              activeDepartmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              initialRequestId={selectedRequestId}
              listResetSignal={requestsListResetSignal}
              focusMode={isFocusActive}
              onToggleFocusMode={() => setFocusMode((f) => !f)}
              onClearInitialRequest={() => setSelectedRequestId(null)}
              onOpenMeetingRoom={(req) => setActiveMeetingRequest(req)}
              onToast={showToast}
              isMobile={isMobile}
              mobileUrgentOnly={mobileUrgentOnly}
              openNewRequestSignal={openNewRequestSignal}
              onActiveRequestChange={setMobileActiveRequestId}
            />
          )}

          {view === 'cal' && !isClient && (
            <FiscalCalendarView
              currentUser={currentUser}
              clients={clients}
              departments={departments}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              onToast={showToast}
            />
          )}

          {view === 'inbox' && !isClient && (
            <SmartInboxView clients={clients} onToast={showToast} />
          )}

          {view === 'fiscal-rules' && !isClient && (
            <FiscalRulesSettingsView
              currentUser={currentUser}
              clients={clients}
              departments={departments}
              onToast={showToast}
            />
          )}

          {view === 'cal' && isClient && (
            <DashboardView
              user={currentUser}
              requestTypes={requestTypes}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              onNavigate={handleNavigate}
              onSelectRequest={(reqId) => handleNavigate('reqs', reqId)}
              onToast={showToast}
            />
          )}

          {view === 'native-hub' && !isClient && (
            <NativeHubView
              currentUser={currentUser}
              clients={clients}
              onNavigate={handleNavigate}
              onToast={showToast}
            />
          )}

          {view === 'settings' && !isClient && (currentUser.role === 'admin' || currentUser.is_manager) && (
            <OfficeSettingsView
              currentUser={currentUser}
              clients={clients}
              themePreference={themePreference}
              onChangeThemePreference={handleChangeThemePreference}
              onNavigate={handleNavigate}
              onToast={showToast}
              onDataReset={async () => {
                await Promise.all([loadDemoCatalog(), loadReferenceData()]);
              }}
            />
          )}

          {view === 'forms' && !isClient && (
            <NativeFormsView
              clients={clients}
              onToast={showToast}
              onOpenPublicForm={(slug) => setPublicRoute({ type: 'form', param: slug })}
              onOpenRequest={(reqId) => handleNavigate('reqs', reqId)}
            />
          )}

          {view === 'types' && !isClient && (
            <RequestTypesView
              currentUser={currentUser}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              onOpenForms={() => handleNavigate('forms')}
              onOpenRequest={(reqId) => handleNavigate('reqs', reqId)}
              onToast={showToast}
            />
          )}

          {view === 'deps' && !isClient && (
            <DepartmentsView
              currentUser={currentUser}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              onOpenRequest={(reqId) => handleNavigate('reqs', reqId)}
              onOpenTypes={() => handleNavigate('types')}
              onOpenTeam={() => handleNavigate('emps')}
              onOpenClients={() => handleNavigate('clients')}
              onRefresh={async () => {
                await Promise.all([loadReferenceData(currentUser), loadDemoCatalog()]);
              }}
              onToast={showToast}
            />
          )}

          {view === 'emps' && !isClient && (
            <EmployeesView
              currentUser={currentUser}
              departmentFilter={activeDepartmentFilter}
              onChangeDepartmentFilter={setActiveDepartmentFilter}
              onRefresh={async () => {
                await Promise.all([loadReferenceData(currentUser), loadDemoCatalog()]);
              }}
              onToast={showToast}
            />
          )}

          {view === 'aud' && !isClient && (
            <AuditLogsView
              currentUser={currentUser}
              onDatabaseReseeded={async () => {
                await loadDemoCatalog();
                const freshMe = await api.getMe();
                setCurrentUser(freshMe);
                await loadReferenceData(freshMe);
              }}
            />
          )}

          {view === 'not' && (
            <NotificationsView
              isClientUser={isClient}
              onUnreadChange={setUnreadCount}
              onOpenRequest={(reqId) => handleNavigate('reqs', reqId)}
              onNavigate={(nextView, entityId) => handleNavigate(nextView, entityId)}
              onToast={showToast}
            />
          )}
          </Suspense>
        </main>
      </div>

      {securityModalOpen && (
        <Suspense fallback={null}>
          <SecurityModal
            themePreference={themePreference}
            onChangeThemePreference={handleChangeThemePreference}
            onClose={() => setSecurityModalOpen(false)}
            onToast={showToast}
          />
        </Suspense>
      )}

      {activeMeetingRequest && (
        <Suspense fallback={null}>
          <MeetingRoomModal
            request={activeMeetingRequest}
            currentUserName={currentUser.name}
            onClose={() => setActiveMeetingRequest(null)}
          />
        </Suspense>
      )}

      <CommandPaletteModal
        isOpen={commandPaletteOpen}
        isClientUser={isClient}
        clients={clients}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectRequest={(reqId) => handleNavigate('reqs', reqId)}
        onSelectClient={(clientId) => handleNavigate('clients', clientId)}
        onNavigate={(nextView) => handleNavigate(nextView)}
      />

      {/* Mobile Bottom Navigation (Hidden inside full-screen chat) */}
      {isMobile && !isMobileChatOpen && (
        <MobileBottomNav
          isClient={isClient}
          activeView={view}
          mobileUrgentOnly={mobileUrgentOnly}
          unreadCount={unreadCount}
          onSelectQueue={() => {
            setMobileUrgentOnly(false);
            handleNavigate('reqs');
          }}
          onSelectUrgent={() => {
            setMobileUrgentOnly(true);
            handleNavigate('reqs');
          }}
          onOpenNewRequest={() => {
            setMobileUrgentOnly(false);
            handleNavigate('reqs');
            setOpenNewRequestSignal((c) => c + 1);
          }}
          onSelectVault={() => handleNavigate('docs')}
          onSelectAlerts={() => handleNavigate('not')}
          onOpenMenu={() => setMobileMenuSheetOpen(true)}
        />
      )}

      {/* Mobile Full Modules Menu Sheet */}
      {isMobile && (
        <MobileBottomSheet
          isOpen={mobileMenuSheetOpen}
          onClose={() => setMobileMenuSheetOpen(false)}
          title="Menu ContaCRM"
          subtitle={`${currentUser.name} • ${isClient ? 'Portal do Cliente' : currentUser.department_name || 'Escritório'}`}
          testId="mobile-menu-sheet"
        >
          <div className="space-y-4">
            {demoAccounts.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Alternar Perfil de Acesso
                </label>
                <select
                  value={currentUser.email}
                  onChange={(e) => {
                    setMobileMenuSheetOpen(false);
                    void handleQuickSwitchPersona(e.target.value);
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                >
                  {demoAccounts.map((acc) => (
                    <option key={acc.email} value={acc.email}>
                      {acc.name} ({acc.role === 'client_user' ? 'Portal Cliente' : acc.label || acc.department || acc.role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {navItems.map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setMobileUrgentOnly(false);
                      setMobileMenuSheetOpen(false);
                      handleNavigate(item.id);
                    }}
                    className={`min-h-[52px] p-3 rounded-2xl border text-left flex items-center gap-2.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuSheetOpen(false);
                  setSecurityModalOpen(true);
                }}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <KeyRound className="w-4 h-4 text-amber-500" />
                <span>Segurança 2FA</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuSheetOpen(false);
                  void handleLogout();
                }}
                className="min-h-[44px] px-3 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>Sair</span>
              </button>
            </div>
          </div>
        </MobileBottomSheet>
      )}
    </div>
  );
}
