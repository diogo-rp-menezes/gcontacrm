import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Inbox,
  List,
  Mail,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatDocument } from '../lib/domain';
import {
  buildClientActionItems,
  filterClientActions,
  formatCategoryLabel,
  formatMeetingSchedulePt,
  summarizeClientPortal,
} from '../lib/clientPortal';
import {
  TAX_REGIME_LABELS,
  type ClientActionCategory,
  type ClientActionItem,
  type ClientDashboardData,
  type RequestPriority,
  type RequestType,
} from '../types/crm';
import { ClientActionDetailPanel } from './ClientActionDetailPanel';
import { InteractiveItemsCalendar } from './InteractiveItemsCalendar';

interface ClientPortalViewProps {
  data: ClientDashboardData;
  requestTypes: RequestType[];
  userClientId?: string | null;
  onRefresh: () => Promise<void> | void;
  onNavigate: (view: string) => void;
  onSelectRequest?: (requestId: string) => void;
  onToast?: (msg: string) => void;
}

const URGENCY_META = {
  overdue: {
    stripe: 'border-l-rose-500',
    chip: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  },
  waiting: {
    stripe: 'border-l-amber-500',
    chip: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  due_soon: {
    stripe: 'border-l-orange-500',
    chip: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  },
  upcoming: {
    stripe: 'border-l-sky-500',
    chip: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  done: {
    stripe: 'border-l-emerald-500',
    chip: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
} as const;

export const ClientPortalView: React.FC<ClientPortalViewProps> = ({
  data,
  requestTypes,
  userClientId,
  onRefresh,
  onNavigate,
  onSelectRequest,
  onToast,
}) => {
  const [category, setCategory] = useState<ClientActionCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);

  // Quick request modal state
  const [showQuickModal, setShowQuickModal] = useState(false);
  const [availableTypes, setAvailableTypes] = useState<RequestType[]>(requestTypes);
  const [quickTypeId, setQuickTypeId] = useState<string>(requestTypes[0]?.id || '');
  const [quickPriority, setQuickPriority] = useState<RequestPriority>('NORMAL');
  const [quickFieldsData, setQuickFieldsData] = useState<Record<string, unknown>>({});
  const [creatingQuickReq, setCreatingQuickReq] = useState(false);

  const actionItems = useMemo(() => buildClientActionItems(data), [data]);
  const summary = useMemo(() => summarizeClientPortal(data), [data]);
  const filteredActions = useMemo(
    () => filterClientActions(actionItems, category, searchQuery),
    [actionItems, category, searchQuery],
  );

  const selectedAction: ClientActionItem | null = useMemo(
    () => actionItems.find((a) => a.id === selectedActionId) ?? null,
    [actionItems, selectedActionId],
  );

  const categoryCounts = useMemo(
    () => ({
      ALL: actionItems.length,
      URGENT: filterClientActions(actionItems, 'URGENT', '').length,
      DOCUMENTS: filterClientActions(actionItems, 'DOCUMENTS', '').length,
      REQUESTS: filterClientActions(actionItems, 'REQUESTS', '').length,
      OBLIGATIONS: filterClientActions(actionItems, 'OBLIGATIONS', '').length,
      MEETINGS: filterClientActions(actionItems, 'MEETINGS', '').length,
    }),
    [actionItems],
  );

  const assignedTeam = useMemo(() => {
    if (data.assigned_team && data.assigned_team.length > 0) return data.assigned_team;
    if (data.primary_contact) return [data.primary_contact];
    return [];
  }, [data.assigned_team, data.primary_contact]);

  const recentDocuments = data.recent_documents || [];
  const upcomingMeetings = data.upcoming_meetings || [];
  const publishedTaxes = data.published_taxes || [];
  const deliveredDocuments = data.delivered_documents || [];
  const [busyTaxId, setBusyTaxId] = useState<string | null>(null);

  const formatBrl = (cents: number | null | undefined) => {
    if (cents === null || cents === undefined) return null;
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };

  const handleToggleTaxPaid = async (obId: string, paid: boolean, receiptFile?: File) => {
    setBusyTaxId(obId);
    try {
      const fd = new FormData();
      fd.append('paid', paid ? 'true' : 'false');
      if (receiptFile) fd.append('file', receiptFile);
      await api.confirmObligationPayment(obId, fd);
      onToast?.(
        receiptFile
          ? 'Comprovante enviado e guia marcada como paga!'
          : paid
            ? 'Guia marcada como paga.'
            : 'Marcação de pagamento removida.',
      );
      await onRefresh();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível atualizar o pagamento.');
    } finally {
      setBusyTaxId(null);
    }
  };

  const handleCopyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      setCopiedEmail(email);
      onToast?.('E-mail copiado para a área de transferência.');
      window.setTimeout(() => setCopiedEmail(null), 1800);
    } catch {
      onToast?.(`E-mail: ${email}`);
    }
  };

  const handleOpenQuickModal = async () => {
    let typesList = availableTypes.length > 0 ? availableTypes : requestTypes;
    if (typesList.length === 0) {
      try {
        typesList = await api.listRequestTypes();
      } catch {
        typesList = [];
      }
    }
    setAvailableTypes(typesList);
    setQuickTypeId(typesList[0]?.id || '');
    setQuickPriority('NORMAL');
    setQuickFieldsData({});
    setShowQuickModal(true);
  };

  const handleCreateQuickRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetClientId = userClientId || data.client.id;
    if (!targetClientId || !quickTypeId) return;
    setCreatingQuickReq(true);
    try {
      const created = await api.createRequest({
        client_id: targetClientId,
        request_type_id: quickTypeId,
        priority: quickPriority,
        data: quickFieldsData,
      });
      setShowQuickModal(false);
      setQuickFieldsData({});
      onToast?.(`Solicitação Rápida #${created.protocol} aberta com sucesso!`);
      await onRefresh();
    } catch (err) {
      onToast?.(
        err instanceof Error
          ? err.message
          : 'Não foi possível criar a solicitação rápida. Verifique os campos obrigatórios.',
      );
    } finally {
      setCreatingQuickReq(false);
    }
  };

  const renderActionIcon = (kind: ClientActionItem['kind']) => {
    if (kind === 'document_pendency') return <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
    if (kind === 'request') return <Inbox className="w-4 h-4 text-sky-600 dark:text-sky-400" />;
    if (kind === 'meeting') return <Video className="w-4 h-4 text-violet-600 dark:text-violet-400" />;
    return <Calendar className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
  };

  const filterTabs: { id: ClientActionCategory; label: string; count: number }[] = [
    { id: 'ALL', label: 'Todas', count: categoryCounts.ALL },
    { id: 'URGENT', label: 'Urgentes', count: categoryCounts.URGENT },
    { id: 'DOCUMENTS', label: 'Documentos', count: categoryCounts.DOCUMENTS },
    { id: 'REQUESTS', label: 'Solicitações', count: categoryCounts.REQUESTS },
    { id: 'OBLIGATIONS', label: 'Obrigações', count: categoryCounts.OBLIGATIONS },
    ...(categoryCounts.MEETINGS > 0
      ? [{ id: 'MEETINGS' as const, label: 'Reuniões', count: categoryCounts.MEETINGS }]
      : []),
  ];

  const { client } = data;
  const overdueTotal = summary.overdue_document_pendencies + summary.late_obligations;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
              {TAX_REGIME_LABELS[client.tax_regime] || client.tax_regime}
            </span>
            {summary.compliance_rate_pct !== null && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-semibold ${
                  summary.compliance_rate_pct >= 90
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : summary.compliance_rate_pct >= 70
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {summary.compliance_rate_pct}% em conformidade
              </span>
            )}
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {client.trade_name || client.legal_name}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {client.document_type}: {formatDocument(client.document)} • {client.email}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenQuickModal}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Solicitação Rápida</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Cofre ({data.documents_count})</span>
          </button>
        </div>
      </div>

      {/* Interactive KPI row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setCategory(category === 'URGENT' ? 'ALL' : 'URGENT')}
          className={`text-left p-5 rounded-xl bg-white dark:bg-slate-900 border transition-colors cursor-pointer ${
            category === 'URGENT'
              ? 'border-rose-500 ring-1 ring-rose-500/40'
              : 'border-slate-200 dark:border-slate-800 hover:border-rose-500/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Ações Prioritárias
            </span>
            <AlertTriangle
              className={`w-4 h-4 ${overdueTotal > 0 ? 'text-rose-500' : 'text-amber-500'}`}
            />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {summary.urgent_actions_count}
          </div>
          <div
            className={`text-xs mt-1 ${
              overdueTotal > 0
                ? 'text-rose-600 dark:text-rose-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {overdueTotal === 0
              ? 'Nenhum prazo vencido'
              : overdueTotal === 1
                ? '1 item em atraso'
                : `${overdueTotal} itens em atraso`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategory(category === 'DOCUMENTS' ? 'ALL' : 'DOCUMENTS')}
          className={`text-left p-5 rounded-xl bg-white dark:bg-slate-900 border transition-colors cursor-pointer ${
            category === 'DOCUMENTS'
              ? 'border-emerald-500 ring-1 ring-emerald-500/40'
              : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Docs Solicitados
            </span>
            <FileText className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {summary.open_document_pendencies}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.submitted_document_pendencies === 0
              ? 'Envio direto pelo painel'
              : summary.submitted_document_pendencies === 1
                ? '1 enviado em análise'
                : `${summary.submitted_document_pendencies} enviados em análise`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategory(category === 'REQUESTS' ? 'ALL' : 'REQUESTS')}
          className={`text-left p-5 rounded-xl bg-white dark:bg-slate-900 border transition-colors cursor-pointer ${
            category === 'REQUESTS'
              ? 'border-sky-500 ring-1 ring-sky-500/40'
              : 'border-slate-200 dark:border-slate-800 hover:border-sky-500/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Solicitações Abertas
            </span>
            <Inbox className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {summary.open_requests}
          </div>
          <div
            className={`text-xs mt-1 ${
              summary.waiting_client_requests > 0
                ? 'text-amber-600 dark:text-amber-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {summary.waiting_client_requests === 0
              ? 'Sem retorno pendente'
              : summary.waiting_client_requests === 1
                ? '1 aguardando seu retorno'
                : `${summary.waiting_client_requests} aguardando seu retorno`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategory(category === 'OBLIGATIONS' ? 'ALL' : 'OBLIGATIONS')}
          className={`text-left p-5 rounded-xl bg-white dark:bg-slate-900 border transition-colors cursor-pointer ${
            category === 'OBLIGATIONS'
              ? 'border-amber-500 ring-1 ring-amber-500/40'
              : 'border-slate-200 dark:border-slate-800 hover:border-amber-500/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Guias & Vencimentos
            </span>
            <Calendar className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {summary.pending_obligations + summary.late_obligations}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.upcoming_obligations_7d === 0
              ? `${summary.completed_obligations_total} entregues no período`
              : summary.upcoming_obligations_7d === 1
                ? '1 vence nos próximos 7 dias'
                : `${summary.upcoming_obligations_7d} vencem nos próximos 7 dias`}
          </div>
        </button>
      </div>

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Left/Main: Unified Action Center */}
        <section className="xl:col-span-2 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Central de Pendências e Próximas Ações
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Selecione um item para detalhes, envio de arquivos ou resposta.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setViewMode('calendar')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    viewMode === 'calendar'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span>Calendário</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    viewMode === 'list'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Lista</span>
                </button>
              </div>
              <div className="relative w-full sm:w-52 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar pendência..."
                  aria-label="Buscar pendência ou protocolo"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
            </div>
          </div>

          {/* Filter pills */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
            {filterTabs.map((tab) => {
              const active = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[11px] tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Action list */}
          {filteredActions.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto opacity-80" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Tudo em dia neste filtro
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {searchQuery
                  ? 'Nenhum item corresponde à busca digitada.'
                  : 'Não há pendências abertas nesta categoria no momento.'}
              </p>
              {(category !== 'ALL' || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setCategory('ALL');
                    setSearchQuery('');
                  }}
                  className="mt-2 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          ) : viewMode === 'calendar' ? (
            <InteractiveItemsCalendar
              items={filteredActions}
              getKey={(item) => item.id}
              getDate={(item) => item.due_date}
              getTone={(item) => {
                if (item.urgency === 'overdue') return 'error';
                if (item.urgency === 'waiting' || item.urgency === 'due_soon') return 'warning';
                if (item.kind === 'meeting') return 'primary';
                return 'success';
              }}
              undatedLabel="Sem prazo definido"
              emptyDayMessage="Nenhuma pendência para esta data. Clique em outro dia destacado ou alterne para Lista."
              renderItem={(item) => {
                const style = URGENCY_META[item.urgency];
                const isSelected = selectedActionId === item.id;
                return (
                  <button
                    type="button"
                    onClick={() => setSelectedActionId(item.id)}
                    className={`w-full text-left p-3 rounded-xl border border-l-4 ${style.stripe} transition-colors space-y-1.5 cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500/50'
                        : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-800 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                        {item.title}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${style.chip}`}>
                        {item.status_label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          item.urgency === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {item.countdown_label}
                      </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-0.5">
                        {item.action_label}
                        <ChevronRight className="w-3 h-3" />
                      </span>
                    </div>
                  </button>
                );
              }}
            />
          ) : (
            <div className="space-y-2">
              {filteredActions.map((item) => {
                const style = URGENCY_META[item.urgency];
                const isSelected = selectedActionId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedActionId(item.id)}
                    className={`w-full text-left p-3.5 rounded-xl border border-l-4 ${style.stripe} transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500/50'
                        : 'bg-slate-50/60 dark:bg-slate-800/35 border-slate-200/80 dark:border-slate-800 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/70 shrink-0">
                        {renderActionIcon(item.kind)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {item.title}
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${style.chip}`}>
                            {item.status_label}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {item.subtitle}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              item.urgency === 'overdue'
                                ? 'text-rose-600 dark:text-rose-400'
                                : ''
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            {item.countdown_label}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="hidden sm:inline text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {item.action_label}
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Compact Column */}
        <aside className="space-y-5">
          {/* Published Tax Guides (Vencimentos de Impostos & Guias) */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 text-emerald-500" />
                Impostos & Guias
              </h2>
              <span className="text-[11px] font-mono text-slate-500">
                {publishedTaxes.length} guia(s)
              </span>
            </div>

            {publishedTaxes.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nenhuma guia de imposto publicada pelo escritório no momento.
              </p>
            ) : (
              <div className="space-y-2.5">
                {publishedTaxes.slice(0, 5).map((tax) => {
                  const isPaid = Boolean(tax.client_paid_at);
                  const isBusy = busyTaxId === tax.id;
                  const amountLabel = formatBrl(tax.tax_amount_cents);
                  return (
                    <div
                      key={tax.id}
                      className={`p-3 rounded-xl border space-y-2 ${
                        isPaid
                          ? 'bg-emerald-500/5 border-emerald-500/30'
                          : 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-xs text-slate-900 dark:text-white">
                              {tax.code}
                            </span>
                            <span className="text-[11px] text-slate-500">• {tax.competence}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Vence em <strong className="font-mono">{tax.due_date.split('-').reverse().join('/')}</strong>
                            {amountLabel ? ` • ${amountLabel}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            isPaid
                              ? 'bg-emerald-600 text-white'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {isPaid ? 'Pago' : 'A pagar'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {tax.document_id && (
                          <button
                            type="button"
                            onClick={() =>
                              void api.downloadDocument(
                                tax.document_id!,
                                tax.document_name || `${tax.code}_${tax.competence}.pdf`,
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3 text-emerald-400" />
                            Baixar PDF
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleTaxPaid(tax.id, !isPaid)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                            isPaid
                              ? 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {isPaid ? 'Desmarcar' : 'Marcar Pago'}
                        </button>
                        <label className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer">
                          <Upload className="w-3 h-3 text-amber-500" />
                          <span>{tax.payment_receipt_name ? 'Trocar Comprov.' : 'Comprovante'}</span>
                          <input
                            type="file"
                            className="hidden"
                            disabled={isBusy}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleToggleTaxPaid(tax.id, true, f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Delivered Documents & Reports (Holerites, Folha de Ponto, Balancetes) */}
          {deliveredDocuments.length > 0 && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileText className="w-4 h-4 text-sky-500" />
                  Documentos Entregues
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {deliveredDocuments.length}
                </span>
              </div>
              <div className="space-y-2">
                {deliveredDocuments.slice(0, 5).map((docOb) => (
                  <div
                    key={docOb.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {docOb.name}
                      </div>
                      <div className="text-[11px] text-slate-500">Comp. {docOb.competence}</div>
                    </div>
                    {docOb.document_id && (
                      <button
                        type="button"
                        onClick={() =>
                          void api.downloadDocument(
                            docOb.document_id!,
                            docOb.document_name || `${docOb.code}_${docOb.competence}.pdf`,
                          )
                        }
                        className="p-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 cursor-pointer shrink-0"
                        title="Baixar documento"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Upcoming Meetings */}
          {upcomingMeetings.length > 0 && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Video className="w-4 h-4 text-violet-500" />
                  Próximas Reuniões
                </h2>
              </div>
              <div className="space-y-2.5">
                {upcomingMeetings.slice(0, 3).map((mtg) => (
                  <button
                    key={mtg.request_id}
                    type="button"
                    onClick={() => {
                      if (onSelectRequest) {
                        onSelectRequest(mtg.request_id);
                      } else {
                        onNavigate('reqs');
                      }
                    }}
                    className="w-full text-left p-3 rounded-lg bg-violet-500/8 hover:bg-violet-500/15 border border-violet-500/20 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {mtg.title}
                    </div>
                    <div className="text-[11px] text-violet-700 dark:text-violet-300 font-medium mt-0.5">
                      {formatMeetingSchedulePt(mtg.starts_at, mtg.duration_min)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
                      <span>#{mtg.protocol}</span>
                      <span className="font-semibold text-violet-600 dark:text-violet-400">
                        Entrar na sala →
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Recent Vault Documents */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-emerald-500" />
                Documentos Recentes
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('docs')}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 hover:underline cursor-pointer"
              >
                Ver cofre <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentDocuments.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                Nenhum documento compartilhado recentemente.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {recentDocuments.slice(0, 5).map((doc) => (
                  <div
                    key={doc.id}
                    className="py-2.5 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {doc.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <span>{formatBytes(doc.size)}</span>
                        {doc.category && <span>• {formatCategoryLabel(doc.category)}</span>}
                        {doc.review_status === 'PENDING_REVIEW' && (
                          <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                            Em análise
                          </span>
                        )}
                        {doc.review_status === 'REJECTED' && (
                          <span className="px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold">
                            Reenviar
                          </span>
                        )}
                      </div>
                    </div>
                    {doc.has_binary && (
                      <button
                        type="button"
                        onClick={() => api.downloadDocument(doc.id, doc.name)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer shrink-0"
                        title={`Baixar ${doc.name}`}
                        aria-label={`Baixar ${doc.name}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Assigned Accounting Team */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-500" />
              Equipe Responsável
            </h2>

            {assignedTeam.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                Sua conta ainda não possui responsáveis atribuídos.
              </p>
            ) : (
              <div className="space-y-2.5">
                {assignedTeam.map((member) => {
                  const initials = member.name
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() || '')
                    .join('');
                  return (
                    <div
                      key={`${member.department}-${member.email}`}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center shrink-0">
                          {initials || 'CT'}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {member.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {member.department}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyEmail(member.email)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                          title={`Copiar e-mail de ${member.name}`}
                          aria-label={`Copiar e-mail de ${member.name}`}
                        >
                          {copiedEmail === member.email ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={`mailto:${member.email}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-white dark:hover:bg-slate-800"
                          title={`Enviar e-mail para ${member.name}`}
                          aria-label={`Enviar e-mail para ${member.name}`}
                        >
                          <Mail className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Action Detail Slide-over Panel */}
      <ClientActionDetailPanel
        item={selectedAction}
        clientId={client.id}
        permissions={data.permissions}
        onClose={() => setSelectedActionId(null)}
        onUploaded={onRefresh}
        onSelectRequest={onSelectRequest}
        onNavigate={onNavigate}
        onToast={onToast}
      />

      {/* Quick Request Modal */}
      {showQuickModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowQuickModal(false)}
        >
          <form
            onSubmit={handleCreateQuickRequest}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Nova Solicitação Rápida
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Abra um protocolo diretamente pelo painel sem sair desta tela.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Fechar modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tipo de Solicitação *
                </label>
                <select
                  required
                  value={quickTypeId}
                  onChange={(e) => {
                    setQuickTypeId(e.target.value);
                    setQuickFieldsData({});
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {availableTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name} (SLA {rt.sla_days}d)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Prioridade
                </label>
                <select
                  value={quickPriority}
                  onChange={(e) => setQuickPriority(e.target.value as RequestPriority)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="LOW">Baixa</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">Alta</option>
                </select>
              </div>
            </div>

            {(() => {
              const selectedType = availableTypes.find((t) => t.id === quickTypeId);
              if (!selectedType) return null;
              return selectedType.fields
                .filter((f) => f.field_type !== 'file')
                .map((field) => (
                  <div key={field.key}>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      {field.label} {field.required && '*'}
                    </label>
                    {field.field_type === 'select' ? (
                      <select
                        required={field.required}
                        value={String(quickFieldsData[field.key] || '')}
                        onChange={(e) =>
                          setQuickFieldsData({
                            ...quickFieldsData,
                            [field.key]: e.target.value,
                          })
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
                        value={String(quickFieldsData[field.key] || '')}
                        onChange={(e) =>
                          setQuickFieldsData({
                            ...quickFieldsData,
                            [field.key]: e.target.value,
                          })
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
                        value={String(quickFieldsData[field.key] || '')}
                        onChange={(e) =>
                          setQuickFieldsData({
                            ...quickFieldsData,
                            [field.key]: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    )}
                  </div>
                ));
            })()}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingQuickReq}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {creatingQuickReq ? 'Abrindo protocolo...' : 'Criar Solicitação'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
