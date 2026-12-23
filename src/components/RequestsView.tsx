import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  Clock,
  Columns3,
  FileDown,
  History,
  Inbox,
  LayoutGrid,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Plus,
  Search,
  Video,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  filterServiceRequests,
  formatIsoDateBr,
  getDefaultDepartmentFilter,
  isScopedEmployee,
  isSlaExpiringWithinHours,
} from '../lib/domain';
import { evaluateMeetingAvailability } from '../lib/meetingSchedule';
import {
  formatBulkResultMessage,
  pruneSelection,
  toggleSelectAllVisible,
  toggleSelectionId,
  type RequestsViewMode,
} from '../lib/requestsBoard';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type BulkRequestsUpdatePayload,
  type Client,
  type Department,
  type Employee,
  type Me,
  type Message,
  type RequestPriority,
  type RequestStatus,
  type RequestType,
  type ServiceRequest,
} from '../types/crm';
import { RequestChatView, STATUS_BADGE, renderSlaPill } from './RequestChatView';
import { RequestsBulkBar } from './RequestsBulkBar';
import { RequestsKanbanBoard } from './RequestsKanbanBoard';
import { MobileRequestsInbox } from './mobile/MobileRequestsInbox';
import { MobileQuickRequestSheet } from './mobile/MobileQuickRequestSheet';
import { MobileRequestChat } from './mobile/MobileRequestChat';

interface RequestsViewProps {
  user: Me;
  clients: Client[];
  departments?: Department[];
  employees: Employee[];
  requestTypes: RequestType[];
  activeDepartmentFilter?: string;
  onChangeDepartmentFilter?: (deptId: string) => void;
  initialRequestId?: string | null;
  listResetSignal?: number;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  onClearInitialRequest?: () => void;
  onOpenMeetingRoom: (request: ServiceRequest) => void;
  onToast: (msg: string) => void;
  isMobile?: boolean;
  mobileUrgentOnly?: boolean;
  openNewRequestSignal?: number;
  onActiveRequestChange?: (requestId: string | null) => void;
}

export const RequestsView: React.FC<RequestsViewProps> = ({
  user,
  clients,
  departments = [],
  employees,
  requestTypes,
  activeDepartmentFilter,
  onChangeDepartmentFilter,
  initialRequestId,
  listResetSignal = 0,
  focusMode = false,
  onToggleFocusMode,
  onClearInitialRequest,
  onOpenMeetingRoom,
  onToast,
  isMobile = false,
  mobileUrgentOnly = false,
  openNewRequestSignal = 0,
  onActiveRequestChange,
}) => {
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [selectedRequest, setSelectedRequest] = useState<ServiceRequest | null>(null);
  const [initialChatTab, setInitialChatTab] = useState<'chat' | 'timeline'>('chat');
  const [openingRequestId, setOpeningRequestId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [departmentFilter, setDepartmentFilter] = useState<string>(
    () => activeDepartmentFilter ?? getDefaultDepartmentFilter(user),
  );
  const [expiring4hOnly, setExpiring4hOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);

  const canManageQueue = user.role !== 'client_user';
  const [viewMode, setViewMode] = useState<RequestsViewMode>(() => {
    try {
      const saved = localStorage.getItem('contacrm_requests_view_mode');
      if (saved === 'list' || saved === 'kanban') return saved;
    } catch {
      // ignore storage access issues
    }
    return user.role === 'admin' || user.is_manager ? 'kanban' : 'list';
  });
  const [showCancelledColumn, setShowCancelledColumn] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkSubmitting, setBulkSubmitting] = useState<boolean>(false);
  const [movingRequestId, setMovingRequestId] = useState<string | null>(null);

  const scopedEmployee = isScopedEmployee(user);

  const handleChangeViewMode = (nextMode: RequestsViewMode) => {
    setViewMode(nextMode);
    try {
      localStorage.setItem('contacrm_requests_view_mode', nextMode);
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (activeDepartmentFilter !== undefined) {
      setDepartmentFilter(activeDepartmentFilter);
    } else {
      setDepartmentFilter(getDefaultDepartmentFilter(user));
    }
  }, [activeDepartmentFilter, user.user_id, user.department_id, user.role]);

  const handleSelectDepartmentFilter = (nextDept: string) => {
    setDepartmentFilter(nextDept);
    onChangeDepartmentFilter?.(nextDept);
  };

  // New Request Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newClientId, setNewClientId] = useState(user.client_id || clients[0]?.id || '');
  const [newTypeId, setNewTypeId] = useState(requestTypes[0]?.id || '');
  const [newPriority, setNewPriority] = useState<RequestPriority>('NORMAL');
  const [newFieldsData, setNewFieldsData] = useState<Record<string, unknown>>({});
  const [creatingReq, setCreatingReq] = useState(false);

  const loadDetail = useCallback(
    async (id: string, showSpinner = false, targetTab?: 'chat' | 'timeline') => {
      if (targetTab) setInitialChatTab(targetTab);
      if (showSpinner) setOpeningRequestId(id);
      try {
        const [detail, msgs] = await Promise.all([
          api.getRequest(id),
          api.getRequestMessages(id),
        ]);
        setSelectedRequest(detail);
        setMessages(msgs);
        setRequests((prev) =>
          prev.some((r) => r.id === detail.id)
            ? prev.map((r) => (r.id === detail.id ? { ...r, ...detail } : r))
            : prev,
        );
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Erro ao abrir atendimento da solicitação');
      } finally {
        setOpeningRequestId(null);
      }
    },
    [onToast],
  );

  const loadRequests = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.getRequests();
      setRequests(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao carregar solicitações');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  // Open directly into exclusive chat when navigated with a specific request ID (Dashboard / Ctrl+K)
  useEffect(() => {
    if (initialRequestId) {
      void loadDetail(initialRequestId, true);
    }
  }, [initialRequestId, loadDetail]);

  // Return to queue when clicking "Solicitações" in sidebar
  useEffect(() => {
    if (listResetSignal > 0) {
      setSelectedRequest(null);
      setOpeningRequestId(null);
    }
  }, [listResetSignal]);

  // Notify parent when mobile full-screen chat opens/closes
  useEffect(() => {
    onActiveRequestChange?.(selectedRequest?.id ?? openingRequestId ?? null);
  }, [selectedRequest?.id, openingRequestId, onActiveRequestChange]);

  useEffect(() => {
    return () => {
      onActiveRequestChange?.(null);
    };
  }, [onActiveRequestChange]);

  // Trigger quick new request modal/sheet from Mobile Bottom Nav
  useEffect(() => {
    if (openNewRequestSignal > 0) {
      setSelectedRequest(null);
      setOpeningRequestId(null);
      setShowNewModal(true);
    }
  }, [openNewRequestSignal]);

  const handleBackToList = () => {
    setSelectedRequest(null);
    setOpeningRequestId(null);
    onClearInitialRequest?.();
    void loadRequests();
  };

  const handleRequestUpdated = useCallback((updated: ServiceRequest) => {
    setSelectedRequest((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : updated));
    setRequests((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
  }, []);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingReq(true);
    try {
      const created = await api.createRequest({
        client_id: user.role === 'client_user' ? user.client_id || newClientId : newClientId,
        request_type_id: newTypeId,
        priority: newPriority,
        data: newFieldsData,
      });
      setShowNewModal(false);
      setNewFieldsData({});
      onToast(`Solicitação #${created.protocol} aberta! Direcionando para o chat de atendimento...`);
      await loadRequests();
      await loadDetail(created.id, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preencha todos os campos obrigatórios');
    } finally {
      setCreatingReq(false);
    }
  };

  const availableDepartments = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments) {
      if (d.id && d.name) map.set(d.id, d.name);
    }
    for (const rt of requestTypes) {
      if (rt.department_id && rt.department_name && !map.has(rt.department_id)) {
        map.set(rt.department_id, rt.department_name);
      }
    }
    for (const r of requests) {
      if (r.department_id && r.department_name && !map.has(r.department_id)) {
        map.set(r.department_id, r.department_name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [departments, requestTypes, requests]);

  const departmentScopedRequests = useMemo(
    () =>
      departmentFilter === 'ALL'
        ? requests
        : requests.filter((r) => r.department_id === departmentFilter),
    [requests, departmentFilter],
  );

  const expiring4hCount = useMemo(
    () =>
      departmentScopedRequests.filter((r) => isSlaExpiringWithinHours(r.status, r.due_at, 4)).length,
    [departmentScopedRequests],
  );

  const filteredRequests = useMemo(
    () =>
      filterServiceRequests(requests, {
        statusFilter,
        departmentFilter,
        expiring4hOnly,
        searchQuery,
      }),
    [requests, statusFilter, departmentFilter, expiring4hOnly, searchQuery],
  );

  useEffect(() => {
    setSelectedIds((prev) => pruneSelection(prev, requests));
  }, [requests]);

  const selectedRequests = useMemo(() => {
    const idSet = new Set(selectedIds);
    return requests.filter((r) => idSet.has(r.id));
  }, [requests, selectedIds]);

  const allVisibleSelected = useMemo(
    () =>
      filteredRequests.length > 0 &&
      filteredRequests.every((r) => selectedIds.includes(r.id)),
    [filteredRequests, selectedIds],
  );

  const cancelledVisibleCount = useMemo(
    () => filteredRequests.filter((r) => r.status === 'CANCELLED').length,
    [filteredRequests],
  );

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => toggleSelectionId(prev, id));
  }, []);

  const handleToggleSelectAllVisible = () => {
    setSelectedIds((prev) => toggleSelectAllVisible(prev, filteredRequests));
  };

  const handleToggleSelectColumn = useCallback((items: ServiceRequest[]) => {
    setSelectedIds((prev) => toggleSelectAllVisible(prev, items));
  }, []);

  const handleKanbanMoveStatus = useCallback(
    async (req: ServiceRequest, nextStatus: RequestStatus) => {
      if (req.status === nextStatus) return;
      setMovingRequestId(req.id);
      try {
        const updated = await api.updateRequest(req.id, { status: nextStatus });
        setRequests((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
        onToast(
          `Protocolo #${req.protocol} movido para ${REQUEST_STATUS_LABELS[nextStatus]}.`,
        );
      } catch (err) {
        onToast(
          err instanceof Error ? err.message : 'Não foi possível alterar o status da solicitação',
        );
      } finally {
        setMovingRequestId(null);
      }
    },
    [onToast],
  );

  const handleApplyBulk = useCallback(
    async (payload: BulkRequestsUpdatePayload) => {
      setBulkSubmitting(true);
      try {
        const result = await api.bulkUpdateRequests(payload);
        if (result.updated.length > 0) {
          const updatedById = new Map(result.updated.map((item) => [item.id, item]));
          setRequests((prev) =>
            prev.map((r) => (updatedById.has(r.id) ? { ...r, ...updatedById.get(r.id)! } : r)),
          );
        }
        const resolvedIdsSet = new Set<string>([
          ...result.updated.map((item) => item.id),
          ...result.skipped
            .filter((item) => item.reason === 'Nenhuma alteração necessária')
            .map((item) => item.id),
        ]);
        if (resolvedIdsSet.size > 0) {
          setSelectedIds((prev) => prev.filter((id) => !resolvedIdsSet.has(id)));
        }
        onToast(formatBulkResultMessage(result));
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Erro ao aplicar ação em massa');
      } finally {
        setBulkSubmitting(false);
      }
    },
    [onToast],
  );

  const handleExportPdfReport = async () => {
    setExportingPdf(true);
    try {
      await api.downloadRequestsReportPdf({
        status: statusFilter,
        department_id: departmentFilter,
      });
      onToast(`Relatório PDF gerado com ${filteredRequests.length} solicitação(ões)!`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Não foi possível gerar o relatório PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  const selectedTypeObj = requestTypes.find((t) => t.id === newTypeId);

  // Loading state when transitioning directly into a request's exclusive chat
  if (openingRequestId && (!selectedRequest || selectedRequest.id !== openingRequestId)) {
    return (
      <div className="min-h-[420px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center gap-3 p-8 text-center">
        <Loader2 className="w-7 h-7 text-emerald-500 animate-spin" />
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          Abrindo chat exclusivo de atendimento...
        </p>
      </div>
    );
  }

  // Screen 2: Dedicated Exclusive Chat & Timeline Workspace for the clicked request
  if (selectedRequest) {
    if (isMobile) {
      return (
        <MobileRequestChat
          request={selectedRequest}
          messages={messages}
          user={user}
          employees={employees}
          initialTab={initialChatTab}
          onBack={handleBackToList}
          onRequestUpdated={handleRequestUpdated}
          onMessagesChange={setMessages}
          onRefreshDetail={(id) => loadDetail(id, false)}
          onOpenMeetingRoom={onOpenMeetingRoom}
          onToast={onToast}
        />
      );
    }
    return (
      <RequestChatView
        request={selectedRequest}
        messages={messages}
        user={user}
        employees={employees}
        initialTab={initialChatTab}
        focusMode={focusMode}
        onToggleFocusMode={onToggleFocusMode}
        onBack={handleBackToList}
        onRequestUpdated={handleRequestUpdated}
        onMessagesChange={setMessages}
        onRefreshDetail={(id) => loadDetail(id, false)}
        onOpenMeetingRoom={onOpenMeetingRoom}
        onToast={onToast}
      />
    );
  }

  // Mobile Screen 1: Fast Triage Inbox + 2-Step Quick Request Bottom Sheet
  if (isMobile) {
    return (
      <>
        <MobileRequestsInbox
          user={user}
          requests={requests}
          loading={loading}
          urgentMode={mobileUrgentOnly}
          departments={availableDepartments}
          departmentFilter={departmentFilter}
          canSwitchDepartment={!scopedEmployee}
          onChangeDepartmentFilter={handleSelectDepartmentFilter}
          onOpenRequest={(id) => void loadDetail(id, true, 'chat')}
          onOpenNewRequest={() => setShowNewModal(true)}
          onRefresh={() => void loadRequests()}
        />

        <MobileQuickRequestSheet
          isOpen={showNewModal}
          onClose={() => setShowNewModal(false)}
          user={user}
          clients={clients}
          requestTypes={requestTypes}
          onCreated={async (reqId, protocol) => {
            onToast(`Solicitação #${protocol} aberta! Direcionando para o chat...`);
            await loadRequests();
            await loadDetail(reqId, true);
          }}
          onToast={onToast}
        />
      </>
    );
  }

  // Screen 1: Requests Queue — Clicking any card opens its exclusive chat room
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Atendimento e Solicitações
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Abra o chat exclusivo ou visualize a linha do tempo histórica de cada protocolo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Kanban / Lista View Switcher */}
          <div
            role="tablist"
            aria-label="Modo de visualização da fila"
            className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 p-0.5 bg-slate-100/80 dark:bg-slate-900 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'kanban'}
              onClick={() => handleChangeViewMode('kanban')}
              className={`px-2.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'kanban'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => handleChangeViewMode('list')}
              className={`px-2.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'list'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Lista</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setExpiring4hOnly((prev) => !prev)}
            title="Exibir apenas solicitações cujo SLA expira nas próximas 4 horas"
            className={`px-3.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              expiring4hOnly
                ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300 shadow-xs'
                : 'border-amber-500/40 bg-amber-500/5 hover:bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            <span>SLA &lt; 4h ({expiring4hCount})</span>
          </button>

          <select
            aria-label="Filtrar por status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">Todos os Status ({departmentScopedRequests.length})</option>
            {(['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'] as RequestStatus[]).map(
              (st) => (
                <option key={st} value={st}>
                  {REQUEST_STATUS_LABELS[st]}
                </option>
              ),
            )}
          </select>

          <select
            aria-label="Filtrar por departamento"
            value={departmentFilter}
            disabled={scopedEmployee && availableDepartments.length <= 1}
            onChange={(e) => handleSelectDepartmentFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-75"
          >
            {!scopedEmployee && <option value="ALL">Todos os Departamentos</option>}
            {availableDepartments.map((dep) => (
              <option key={dep.id} value={dep.id}>
                {dep.name}
                {dep.id === user.department_id ? ' (Meu Depto)' : ''}
              </option>
            ))}
          </select>

          {onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              title={
                focusMode
                  ? 'Restaurar barra lateral e barra superior (Esc)'
                  : 'Ocultar barra lateral e barra superior para leitura focada'
              }
              className={`px-3.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                focusMode
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
              }`}
            >
              {focusMode ? (
                <>
                  <Minimize2 className="w-4 h-4 text-amber-500" />
                  <span>Sair do Modo Foco</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Modo Foco</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleExportPdfReport}
            disabled={exportingPdf}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-2 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            {exportingPdf ? 'Gerando PDF...' : 'Relatório PDF'}
          </button>

          <button
            type="button"
            onClick={() => {
              setNewClientId(user.client_id || clients[0]?.id || '');
              setNewTypeId(requestTypes[0]?.id || '');
              setShowNewModal(true);
            }}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Nova Solicitação
          </button>
        </div>
      </div>

      {/* Queue Search & Bulk Selection Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="Buscar solicitações"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por protocolo, assunto, cliente ou responsável..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {canManageQueue && filteredRequests.length > 0 && (
            <button
              type="button"
              onClick={handleToggleSelectAllVisible}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                allVisibleSelected
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>
                {allVisibleSelected
                  ? 'Desmarcar visíveis'
                  : `Selecionar visíveis (${filteredRequests.length})`}
              </span>
            </button>
          )}

          {viewMode === 'kanban' && (cancelledVisibleCount > 0 || showCancelledColumn) && (
            <button
              type="button"
              onClick={() => setShowCancelledColumn((prev) => !prev)}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                showCancelledColumn
                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {showCancelledColumn
                ? 'Ocultar Canceladas'
                : `Mostrar Canceladas (${cancelledVisibleCount})`}
            </button>
          )}
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400 font-medium font-mono tabular-nums">
          Exibindo <strong className="text-slate-900 dark:text-white">{filteredRequests.length}</strong>{' '}
          de {requests.length} solicitação(ões)
        </div>
      </div>

      {/* Bulk Action Bar (Office Staff & Managers) */}
      {canManageQueue && selectedRequests.length > 0 && (
        <RequestsBulkBar
          selectedRequests={selectedRequests}
          employees={employees}
          submitting={bulkSubmitting}
          onApplyBulk={handleApplyBulk}
          onClearSelection={() => setSelectedIds([])}
        />
      )}

      {/* Requests Queue: Kanban Board or List Grid */}
      {loading ? (
        <div className="p-12 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
          Carregando fila de solicitações...
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="p-12 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <Inbox className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Nenhuma solicitação encontrada com os filtros atuais.
          </p>
          {(statusFilter !== 'ALL' ||
            departmentFilter !== 'ALL' ||
            expiring4hOnly ||
            searchQuery.trim() !== '') && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('ALL');
                handleSelectDepartmentFilter(scopedEmployee ? getDefaultDepartmentFilter(user) : 'ALL');
                setExpiring4hOnly(false);
                setSearchQuery('');
              }}
              className="mt-2 px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Limpar Filtros
            </button>
          )}
        </div>
      ) : viewMode === 'kanban' ? (
        <RequestsKanbanBoard
          requests={filteredRequests}
          canManageQueue={canManageQueue}
          includeCancelled={showCancelledColumn || statusFilter === 'CANCELLED'}
          selectedIds={selectedIds}
          movingRequestId={movingRequestId}
          onToggleSelect={handleToggleSelect}
          onToggleSelectColumn={handleToggleSelectColumn}
          onMoveStatus={handleKanbanMoveStatus}
          onOpenRequest={(id, tab) => void loadDetail(id, true, tab)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredRequests.map((req) => {
            const isSelected = selectedIds.includes(req.id);
            const miniStages: { key: RequestStatus; label: string; state: 'done' | 'current' | 'upcoming' | 'cancelled' }[] =
              req.status === 'CANCELLED'
                ? [
                    { key: 'OPEN', label: 'Aberta', state: 'done' },
                    { key: 'CANCELLED', label: 'Cancelada', state: 'cancelled' },
                  ]
                : req.status === 'WAITING_CLIENT'
                  ? [
                      { key: 'OPEN', label: 'Aberta', state: 'done' },
                      { key: 'IN_PROGRESS', label: 'Em andamento', state: 'done' },
                      { key: 'WAITING_CLIENT', label: 'Aguard. cliente', state: 'current' },
                      { key: 'DONE', label: 'Concluída', state: 'upcoming' },
                    ]
                  : [
                      {
                        key: 'OPEN',
                        label: 'Aberta',
                        state: req.status === 'OPEN' ? 'current' : 'done',
                      },
                      {
                        key: 'IN_PROGRESS',
                        label: 'Em andamento',
                        state:
                          req.status === 'IN_PROGRESS'
                            ? 'current'
                            : req.status === 'DONE'
                              ? 'done'
                              : 'upcoming',
                      },
                      {
                        key: 'DONE',
                        label: 'Concluída',
                        state: req.status === 'DONE' ? 'done' : 'upcoming',
                      },
                    ];

            return (
              <article
                key={req.id}
                data-testid={`request-card-${req.protocol}`}
                className={`group text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border transition-all flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                    : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 dark:hover:border-emerald-500/50 hover:shadow-md'
                }`}
              >
                <div className="space-y-2.5 w-full">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {canManageQueue && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`Selecionar protocolo #${req.protocol}`}
                          onChange={() => handleToggleSelect(req.id)}
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-emerald-600 dark:[color-scheme:dark] text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        />
                      )}
                      <span className="font-mono tabular-nums text-xs font-semibold text-slate-500 dark:text-slate-400">
                        #{req.protocol}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                        STATUS_BADGE[req.status] || STATUS_BADGE.OPEN
                      }`}
                    >
                      {REQUEST_STATUS_LABELS[req.status]}
                    </span>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => void loadDetail(req.id, true, 'chat')}
                      className="text-left text-sm font-bold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors line-clamp-2 cursor-pointer"
                    >
                      {req.request_type_name}
                    </button>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {req.client_name} · {req.department_name}
                    </p>
                  </div>

                  {/* Mini Visual Status Progression Strip */}
                  <div
                    aria-label={`Progressão: ${REQUEST_STATUS_LABELS[req.status]}`}
                    className="pt-1 space-y-1"
                  >
                    <div className="flex items-center gap-1">
                      {miniStages.map((stage) => (
                        <span
                          key={stage.key}
                          title={stage.label}
                          className={`h-1.5 flex-1 rounded-full transition-colors ${
                            stage.state === 'cancelled'
                              ? 'bg-rose-500'
                              : stage.state === 'done'
                                ? 'bg-emerald-500'
                                : stage.state === 'current'
                                  ? req.status === 'WAITING_CLIENT'
                                    ? 'bg-amber-500'
                                    : 'bg-sky-500'
                                  : 'bg-slate-200 dark:bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                      <span>{miniStages[0].label}</span>
                      <span>{miniStages[miniStages.length - 1].label}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {renderSlaPill(req.sla_status, req.status, req.due_at)}
                    {req.meeting &&
                      (() => {
                        const avail = evaluateMeetingAvailability(req.meeting);
                        if (avail.status === 'ended') return null;
                        return (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border inline-flex items-center gap-1 ${
                              avail.isActive
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20'
                            }`}
                          >
                            <Video className="w-3 h-3" />
                            {avail.isActive ? 'Vídeo ativo agora' : `Vídeo ${avail.startsAtFormatted}`}
                          </span>
                        );
                      })()}
                  </div>
                </div>

                <div className="w-full space-y-2.5">
                  <div className="w-full pt-3 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="truncate">Resp.: {req.assignee_name || 'Fila'}</span>
                    <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
                      {typeof req.messages_count === 'number' && (
                        <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                          <MessageSquare className="w-3 h-3 text-emerald-500" />
                          {req.messages_count}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                        <Clock className="w-3 h-3" />
                        {formatIsoDateBr(req.due_at)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400">
                      Prioridade: {PRIORITY_LABELS[req.priority]}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="card-open-timeline-btn"
                        onClick={() => void loadDetail(req.id, true, 'timeline')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <History className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        <span>Linha do Tempo</span>
                      </button>
                      <button
                        type="button"
                        data-testid="card-open-chat-btn"
                        onClick={() => void loadDetail(req.id, true, 'chat')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <span>Abrir Chat</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Request Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateRequest}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Nova Solicitação Contábil
              </h3>
              <button
                type="button"
                aria-label="Fechar modal"
                onClick={() => setShowNewModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {user.role !== 'client_user' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Cliente *
                </label>
                <select
                  required
                  value={newClientId}
                  onChange={(e) => setNewClientId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.trade_name || c.legal_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tipo de Solicitação *
                </label>
                <select
                  required
                  value={newTypeId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setNewTypeId(nextId);
                    setNewFieldsData({});
                    const nextRt = requestTypes.find((t) => t.id === nextId);
                    if (nextRt?.default_priority) {
                      setNewPriority(nextRt.default_priority);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {requestTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.code ? `[${rt.code}] ` : ''}{rt.name} (SLA {rt.sla_days}d)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Prioridade
                </label>
                <select
                  value={newPriority}
                  onChange={(e) => setNewPriority(e.target.value as RequestPriority)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="LOW">Baixa</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">Alta</option>
                </select>
              </div>
            </div>

            {selectedTypeObj?.instructions && (
              <div className="px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-800 dark:text-amber-300">
                {selectedTypeObj.instructions}
              </div>
            )}

            {selectedTypeObj &&
              selectedTypeObj.fields
                .filter((f) => f.field_type !== 'file')
                .map((field) => {
                  const placeholder =
                    typeof field.validation?.placeholder === 'string'
                      ? field.validation.placeholder
                      : undefined;
                  if (field.field_type === 'checkbox') {
                    return (
                      <label
                        key={field.key}
                        className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          required={field.required}
                          checked={Boolean(newFieldsData[field.key])}
                          onChange={(e) =>
                            setNewFieldsData({ ...newFieldsData, [field.key]: e.target.checked })
                          }
                          className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                        />
                        {field.label} {field.required && '*'}
                      </label>
                    );
                  }
                  return (
                    <div key={field.key}>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        {field.label} {field.required && '*'}
                      </label>
                      {field.field_type === 'select' ? (
                        <select
                          required={field.required}
                          value={String(newFieldsData[field.key] || '')}
                          onChange={(e) =>
                            setNewFieldsData({ ...newFieldsData, [field.key]: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="">Selecione...</option>
                          {(field.options || []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : field.field_type === 'textarea' ? (
                        <textarea
                          rows={2}
                          required={field.required}
                          placeholder={placeholder}
                          value={String(newFieldsData[field.key] || '')}
                          onChange={(e) =>
                            setNewFieldsData({ ...newFieldsData, [field.key]: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      ) : (
                        <input
                          type={
                            field.field_type === 'number'
                              ? 'number'
                              : field.field_type === 'date'
                                ? 'date'
                                : 'text'
                          }
                          required={field.required}
                          placeholder={placeholder}
                          value={String(newFieldsData[field.key] || '')}
                          onChange={(e) =>
                            setNewFieldsData({ ...newFieldsData, [field.key]: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      )}
                    </div>
                  );
                })}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingReq}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
              >
                {creatingReq ? 'Abrindo protocolo...' : 'Abrir Solicitação'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
