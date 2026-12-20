import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  FileText,
  FolderOpen,
  Inbox,
  Loader2,
  Mail,
  Pin,
  PinOff,
  Plus,
  Send,
  Shield,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  CLIENT_NOTE_CATEGORY_LABELS,
  VALID_CLIENT_NOTE_CATEGORIES,
} from '../lib/clientHealth';
import { formatBytes, formatDocument, formatIsoDateBr } from '../lib/domain';
import { maskCpf } from '../lib/inputMasks';
import {
  FISCAL_TASK_PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  TAX_REGIME_LABELS,
  type Client,
  type ClientHealthLevel,
  type ClientNote,
  type ClientNoteCategory,
  type ClientOverview360,
  type ClientPermissions,
  type Department,
  type Employee,
  type Me,
  type RequestPriority,
  type RequestType,
} from '../types/crm';

type Client360Tab = 'overview' | 'notes' | 'profile' | 'vault';

interface Client360PanelProps {
  user: Me;
  client: Client;
  overview: ClientOverview360 | null;
  loading: boolean;
  departments: Department[];
  employees: Employee[];
  requestTypes: RequestType[];
  onClose: () => void;
  onEditClient: (client: Client) => void;
  onDeleteClient: (client: Client) => void;
  onRefreshOverview: () => Promise<void>;
  onRefreshClients: () => Promise<void>;
  onOpenRequest?: (requestId: string) => void;
  onOpenVault?: (clientId: string) => void;
  onOpenCalendar?: () => void;
  onToast: (msg: string) => void;
}

function getHealthTextStyles(level: ClientHealthLevel): {
  text: string;
  surface: string;
  border: string;
} {
  if (level === 'critical') {
    return {
      text: 'text-rose-700 dark:text-rose-300',
      surface: 'bg-rose-500/8 dark:bg-rose-500/12',
      border: 'border-rose-500/30',
    };
  }
  if (level === 'attention') {
    return {
      text: 'text-amber-700 dark:text-amber-300',
      surface: 'bg-amber-500/8 dark:bg-amber-500/12',
      border: 'border-amber-500/30',
    };
  }
  return {
    text: 'text-emerald-700 dark:text-emerald-300',
    surface: 'bg-emerald-500/8 dark:bg-emerald-500/12',
    border: 'border-emerald-500/30',
  };
}

function formatShortDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDueBr(dateStr: string): string {
  if (!dateStr) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
  }
  return formatIsoDateBr(dateStr);
}

export const Client360Panel: React.FC<Client360PanelProps> = ({
  user,
  client,
  overview,
  loading,
  departments,
  employees,
  requestTypes,
  onClose,
  onEditClient,
  onDeleteClient,
  onRefreshOverview,
  onRefreshClients,
  onOpenRequest,
  onOpenVault,
  onOpenCalendar,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<Client360Tab>('overview');
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Quick Note Form
  const [noteCategory, setNoteCategory] = useState<ClientNoteCategory>('geral');
  const [noteContent, setNoteContent] = useState('');
  const [notePinned, setNotePinned] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  // Quick Email Composer Drawer
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  // Quick Request Modal
  const [showQuickReqModal, setShowQuickReqModal] = useState(false);
  const [quickTypeId, setQuickTypeId] = useState(requestTypes[0]?.id || '');
  const [quickPriority, setQuickPriority] = useState<RequestPriority>('NORMAL');
  const [quickFieldsData, setQuickFieldsData] = useState<Record<string, unknown>>({});
  const [creatingQuickReq, setCreatingQuickReq] = useState(false);

  // Partner Form
  const [partnerName, setPartnerName] = useState('');
  const [partnerCpf, setPartnerCpf] = useState('');
  const [partnerRole, setPartnerRole] = useState('Sócio-Administrador');
  const [partnerShare, setPartnerShare] = useState(100);

  const canManageStructure = user.role === 'admin' || user.is_manager;
  const activeClient = overview?.client || client;
  const health = overview?.health || null;
  const partners = overview?.partners || [];
  const permissions: ClientPermissions = overview?.permissions || {
    can_view: true,
    can_upload: true,
    can_create_folder: false,
    can_delete: false,
  };
  const openRequests = overview?.open_requests || [];
  const obligations = overview?.obligations || [];
  const fiscalTasks = overview?.fiscal_tasks || [];
  const recentDocuments = overview?.recent_documents || [];
  const activeShares = overview?.active_shares || [];
  const notes = overview?.notes || [];

  const selectedQuickType = useMemo(
    () => requestTypes.find((t) => t.id === quickTypeId) || requestTypes[0],
    [requestTypes, quickTypeId],
  );

  const handleAssignResponsible = async (departmentId: string, employeeId: string) => {
    const currentAssignments = activeClient.assignments.filter(
      (a) => a.department_id !== departmentId,
    );
    const nextAssignments = employeeId
      ? [
          ...currentAssignments.map((a) => ({
            department_id: a.department_id,
            employee_id: a.employee_id,
            backup_employee_id: a.backup_employee_id,
          })),
          { department_id: departmentId, employee_id: employeeId, backup_employee_id: null },
        ]
      : currentAssignments.map((a) => ({
          department_id: a.department_id,
          employee_id: a.employee_id,
          backup_employee_id: a.backup_employee_id,
        }));

    try {
      await api.updateClientAssignments(activeClient.id, nextAssignments);
      onToast('Carteira de responsáveis atualizada!');
      await Promise.all([onRefreshClients(), onRefreshOverview()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao atribuir responsável');
    }
  };

  const handleUpdatePermissions = async (patch: Partial<ClientPermissions>) => {
    const next = { ...permissions, ...patch };
    try {
      await api.updateClientPermissions(activeClient.id, next);
      onToast('Permissões do cliente no cofre atualizadas!');
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar permissões');
    }
  };

  const handleAddPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.addClientPartner(activeClient.id, {
        name: partnerName.trim(),
        cpf: partnerCpf.trim(),
        role: partnerRole.trim(),
        share_pct: Number(partnerShare),
      });
      setPartnerName('');
      setPartnerCpf('');
      onToast('Sócio adicionado ao QSA!');
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'CPF inválido ou erro ao adicionar sócio');
    }
  };

  const handleRemovePartner = async (partnerId: string) => {
    try {
      await api.deleteClientPartner(activeClient.id, partnerId);
      onToast('Sócio removido do QSA.');
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao remover sócio');
    }
  };

  const handleCompleteObligation = async (obligationId: string, code: string) => {
    setBusyActionId(`ob-${obligationId}`);
    try {
      await api.updateObligationStatus(obligationId, 'done');
      onToast(`Obrigação ${code} marcada como concluída.`);
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao concluir obrigação');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCompleteFiscalTask = async (taskId: string, title: string) => {
    setBusyActionId(`ft-${taskId}`);
    try {
      await api.updateFiscalTask(taskId, { status: 'DONE' });
      onToast(`Tarefa "${title}" concluída.`);
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao concluir tarefa fiscal');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteContent.trim();
    if (!trimmed) return;
    setSavingNote(true);
    try {
      await api.createClientNote(activeClient.id, {
        content: trimmed,
        category: noteCategory,
        pinned: notePinned,
      });
      setNoteContent('');
      setNotePinned(false);
      setNoteCategory('geral');
      onToast('Anotação interna registrada na Ficha 360.');
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar anotação');
    } finally {
      setSavingNote(false);
    }
  };

  const handleTogglePinNote = async (note: ClientNote) => {
    setBusyActionId(`pin-${note.id}`);
    try {
      await api.updateClientNote(activeClient.id, note.id, { pinned: !note.pinned });
      onToast(note.pinned ? 'Anotação desafixada.' : 'Anotação fixada no topo.');
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao atualizar anotação');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteNote = async (note: ClientNote) => {
    setBusyActionId(`del-${note.id}`);
    try {
      await api.deleteClientNote(activeClient.id, note.id);
      onToast('Anotação removida.');
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao remover anotação');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSendQuickEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailSubject.trim() || !emailBody.trim()) return;
    setSendingEmail(true);
    try {
      await api.sendOutboxEmail({
        client_id: activeClient.id,
        to_email: activeClient.email,
        subject: emailSubject.trim(),
        body: emailBody.trim(),
      });
      setShowEmailForm(false);
      setEmailSubject('');
      setEmailBody('');
      onToast(`E-mail registrado para ${activeClient.email}.`);
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao enviar e-mail');
    } finally {
      setSendingEmail(false);
    }
  };

  const handleCreateQuickRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetTypeId = selectedQuickType?.id;
    if (!targetTypeId) return;
    setCreatingQuickReq(true);
    try {
      const created = await api.createRequest({
        client_id: activeClient.id,
        request_type_id: targetTypeId,
        priority: quickPriority,
        data: quickFieldsData,
      });
      setShowQuickReqModal(false);
      setQuickFieldsData({});
      onToast(`Solicitação #${created.protocol} aberta para ${activeClient.trade_name || activeClient.legal_name}.`);
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preencha todos os campos obrigatórios');
    } finally {
      setCreatingQuickReq(false);
    }
  };

  const healthStyle = getHealthTextStyles(health?.level || 'healthy');
  const pendingObligationsList = obligations.filter((o) => o.status !== 'done');

  return (
    <section
      data-testid="client-360-panel"
      aria-label={`Ficha 360 de ${activeClient.trade_name || activeClient.legal_name}`}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden h-fit"
    >
      {/* Top Identity Header */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {TAX_REGIME_LABELS[activeClient.tax_regime] || activeClient.tax_regime}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeClient.document_type} {formatDocument(activeClient.document)}
              </span>
              {activeClient.address?.cidade && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeClient.address.cidade}/{activeClient.address.uf || 'PR'}
                  </span>
                </>
              )}
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mt-1 truncate">
              {activeClient.trade_name || activeClient.legal_name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {activeClient.legal_name} · {activeClient.email}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canManageStructure && (
              <>
                <button
                  type="button"
                  aria-label="Editar cadastro do cliente"
                  onClick={() => onEditClient(activeClient)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="Editar cliente"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
                {user.role === 'admin' && (
                  <button
                    type="button"
                    aria-label="Inativar cliente"
                    onClick={() => onDeleteClient(activeClient)}
                    className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    title="Excluir cliente"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              aria-label="Fechar Ficha 360"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Consolidated Health Status Strip */}
        {health && (
          <div
            data-testid="client-360-health-banner"
            className={`px-3.5 py-2.5 rounded-lg border ${healthStyle.surface} ${healthStyle.border} flex items-center justify-between gap-3`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {health.level === 'healthy' ? (
                <CheckCircle2 className={`w-4 h-4 shrink-0 ${healthStyle.text}`} />
              ) : (
                <AlertTriangle className={`w-4 h-4 shrink-0 ${healthStyle.text}`} />
              )}
              <div className="min-w-0">
                <div className={`text-xs font-bold ${healthStyle.text}`}>
                  Saúde da Conta: {health.label}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                  {health.summary}
                </p>
              </div>
            </div>
            <div className="text-right shrink-0 font-mono tabular-nums">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                {health.pending_total}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">pendência(s)</div>
            </div>
          </div>
        )}

        {/* Quick Actions Bar */}
        <div className="flex flex-wrap items-center gap-2">
          {requestTypes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuickTypeId(requestTypes[0]?.id || '');
                setQuickPriority('NORMAL');
                setQuickFieldsData({});
                setShowQuickReqModal(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova Solicitação</span>
            </button>
          )}

          {onOpenVault && (
            <button
              type="button"
              onClick={() => onOpenVault(activeClient.id)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Abrir Cofre</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setEmailSubject(`Alinhamento Contábil — ${activeClient.trade_name || activeClient.legal_name}`);
              setShowEmailForm((prev) => !prev);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Mail className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span>Enviar E-mail</span>
          </button>

          {onOpenCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span>Agenda Fiscal</span>
            </button>
          )}
        </div>

        {/* Inline Quick Email Composer */}
        {showEmailForm && (
          <form
            onSubmit={handleSendQuickEmail}
            className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Novo e-mail para <span className="font-mono">{activeClient.email}</span>
              </span>
              <button
                type="button"
                onClick={() => setShowEmailForm(false)}
                className="text-slate-400 hover:text-slate-600 text-[11px] cursor-pointer"
              >
                Cancelar
              </button>
            </div>
            <input
              type="text"
              required
              aria-label="Assunto do e-mail"
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              placeholder="Assunto do e-mail"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <textarea
              rows={2}
              required
              aria-label="Mensagem do e-mail"
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
              placeholder="Escreva a orientação ou cobrança de documentos para o cliente..."
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sendingEmail}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingEmail ? 'Enviando...' : 'Disparar E-mail'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 4-Tab Bar */}
      <div
        role="tablist"
        aria-label="Seções da Ficha 360 do cliente"
        className="px-4 pt-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto"
      >
        {(
          [
            { id: 'overview', label: 'Resumo & Pendências', count: health?.pending_total },
            { id: 'notes', label: 'Anotações', count: notes.length },
            { id: 'profile', label: 'Cadastro & QSA', count: partners.length },
            { id: 'vault', label: 'Cofre & Acessos', count: health?.documents_count },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`px-2.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1 ${
                isActive
                  ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span className="font-mono tabular-nums text-[11px] opacity-80">
                  ({tab.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="p-5 space-y-5">
        {loading && !overview ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
            <span>Consolidando visão 360 do cliente...</span>
          </div>
        ) : activeTab === 'overview' ? (
          <>
            {/* Compact 4-Metric Tabular Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div className="p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Solicitações abertas
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                  {health?.open_requests ?? 0}
                </div>
                <div className="text-[11px] text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                  {health?.late_requests ? `${health.late_requests} SLA venc.` : 'SLA em dia'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Obrigações pendentes
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                  {(health?.pending_obligations ?? 0) + (health?.late_obligations ?? 0)}
                </div>
                <div className="text-[11px] text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                  {health?.late_obligations
                    ? `${health.late_obligations} em atraso`
                    : health?.upcoming_obligations_7d
                      ? `${health.upcoming_obligations_7d} em 7 dias`
                      : 'Sem atrasos'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tarefas fiscais
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                  {health?.open_fiscal_tasks ?? 0}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {health?.urgent_fiscal_tasks
                    ? `${health.urgent_fiscal_tasks} urgente(s)`
                    : 'Fluxo regular'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Arquivos no cofre
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                  {health?.documents_count ?? 0}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {activeShares.length} link(s) ativo(s)
                </div>
              </div>
            </div>

            {/* Active Risk Flags */}
            {health && health.risk_flags.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Pontos de atenção identificados
                </h3>
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {health.risk_flags.map((flag) => (
                    <li
                      key={flag.code}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                        <AlertTriangle
                          className={`w-3.5 h-3.5 shrink-0 ${
                            flag.severity === 'critical'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        />
                        <span>{flag.label}</span>
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          flag.severity === 'critical'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {flag.severity === 'critical' ? 'Crítico' : 'Atenção'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Open Requests Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Inbox className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Solicitações em aberto</span>
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {openRequests.length} registro(s)
                </span>
              </div>

              {openRequests.length === 0 ? (
                <div className="px-3 py-4 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500 text-center">
                  Nenhuma solicitação em aberto para este cliente.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {openRequests.map((req) => (
                    <div
                      key={req.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 mr-1.5">
                            #{req.protocol}
                          </span>
                          {req.request_type_name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>{REQUEST_STATUS_LABELS[req.status]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{req.department_name}</span>
                          <span aria-hidden="true">·</span>
                          <span>{req.assignee_name || 'Sem responsável'}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-mono tabular-nums ${
                              req.sla_status === 'late'
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : req.sla_status === 'at_risk'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : ''
                            }`}
                          >
                            Prazo {formatIsoDateBr(req.due_at)}
                          </span>
                        </div>
                      </div>
                      {onOpenRequest && (
                        <button
                          type="button"
                          onClick={() => onOpenRequest(req.id)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>Abrir chat</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Pending Obligations Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Obrigações fiscais pendentes</span>
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {pendingObligationsList.length} pendente(s)
                </span>
              </div>

              {pendingObligationsList.length === 0 ? (
                <div className="px-3 py-4 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500 text-center">
                  Todas as obrigações da competência atual estão concluídas.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {pendingObligationsList.slice(0, 8).map((ob) => {
                    const isBusy = busyActionId === `ob-${ob.id}`;
                    return (
                      <div
                        key={ob.id}
                        className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            <span className="font-mono mr-1.5">{ob.code}</span>
                            {ob.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 font-mono tabular-nums">
                            <span>Comp. {ob.competence}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                ob.status === 'late'
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : ''
                              }
                            >
                              Venc. {formatDueBr(ob.due_date)}
                              {ob.status === 'late' ? ' (Atrasada)' : ''}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCompleteObligation(ob.id, ob.code)}
                          className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? 'Salvando...' : 'Concluir'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Open Fiscal Tasks */}
            {fiscalTasks.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <ClipboardList className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Tarefas fiscais em aberto</span>
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {fiscalTasks.length} aberta(s)
                  </span>
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {fiscalTasks.slice(0, 6).map((ft) => {
                    const isBusy = busyActionId === `ft-${ft.id}`;
                    return (
                      <div
                        key={ft.id}
                        className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {ft.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                            <span>{FISCAL_TASK_PRIORITY_LABELS[ft.priority]}</span>
                            <span aria-hidden="true">·</span>
                            <span>{ft.assignee_name || 'Sem responsável'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Venc. {formatDueBr(ft.due_date)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCompleteFiscalTask(ft.id, ft.title)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? 'Salvando...' : 'Concluir'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : activeTab === 'notes' ? (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateNote}
              data-testid="client-note-form"
              className="space-y-3 pb-4 border-b border-slate-200 dark:border-slate-800"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="client-note-textarea"
                  className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Nova anotação interna da equipe</span>
                </label>
                <span className="text-[11px] text-slate-400">
                  Visível apenas para o escritório
                </span>
              </div>

              <textarea
                id="client-note-textarea"
                rows={3}
                required
                maxLength={1500}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Registre alinhamentos comerciais, alertas fiscais, restrições ou combinado com os sócios..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    aria-label="Categoria da anotação interna"
                    value={noteCategory}
                    onChange={(e) => setNoteCategory(e.target.value as ClientNoteCategory)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    {VALID_CLIENT_NOTE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        Categoria: {CLIENT_NOTE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notePinned}
                      onChange={(e) => setNotePinned(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-600 accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
                    />
                    <span>Fixar no topo</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingNote || !noteContent.trim()}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {savingNote ? 'Salvando...' : 'Salvar Anotação'}
                </button>
              </div>
            </form>

            {notes.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Nenhuma anotação interna registrada para este cliente ainda.
              </div>
            ) : (
              <div
                data-testid="client-notes-list"
                className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {notes.map((note) => {
                  const canEditNote =
                    note.author_user_id === user.user_id ||
                    user.role === 'admin' ||
                    user.is_manager;
                  return (
                    <article
                      key={note.id}
                      data-testid={`client-note-${note.id}`}
                      className="p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`font-semibold ${
                              note.category === 'risco'
                                ? 'text-rose-600 dark:text-rose-400'
                                : note.category === 'fiscal'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {CLIENT_NOTE_CATEGORY_LABELS[note.category]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {note.author_name}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatShortDateTime(note.created_at)}
                          </span>
                          {note.pinned && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                Fixada
                              </span>
                            </>
                          )}
                        </div>

                        {canEditNote && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={
                                note.pinned ? 'Desafixar anotação' : 'Fixar anotação no topo'
                              }
                              disabled={busyActionId === `pin-${note.id}`}
                              onClick={() => void handleTogglePinNote(note)}
                              className="p-1 rounded text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                            >
                              {note.pinned ? (
                                <PinOff className="w-3.5 h-3.5" />
                              ) : (
                                <Pin className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label="Excluir anotação"
                              disabled={busyActionId === `del-${note.id}`}
                              onClick={() => void handleDeleteNote(note)}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                        {note.content}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : activeTab === 'profile' ? (
          <div className="space-y-5">
            {/* Registration Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-[11px] text-slate-500">CNAE Principal</div>
                <div className="font-mono text-slate-900 dark:text-white mt-0.5">
                  {activeClient.main_cnae || 'Não informado'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Telefone / WhatsApp</div>
                <div className="font-mono text-slate-900 dark:text-white mt-0.5">
                  {activeClient.phone || 'Não informado'}
                </div>
              </div>
              {activeClient.notes && (
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-slate-500">Observação cadastral</div>
                  <div className="text-slate-700 dark:text-slate-300 mt-0.5">
                    {activeClient.notes}
                  </div>
                </div>
              )}
            </div>

            {/* Department Portfolio Assignments */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                <span>Responsáveis por Departamento (Roteamento Automático)</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {departments.map((dep) => {
                  const current = activeClient.assignments.find(
                    (a) => a.department_id === dep.id,
                  );
                  const deptEmployees = employees.filter(
                    (e) => e.department_id === dep.id && e.active,
                  );
                  return (
                    <div
                      key={dep.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800"
                    >
                      <label
                        htmlFor={`assign-${dep.id}`}
                        className="block text-[11px] font-semibold text-slate-500"
                      >
                        {dep.name}
                      </label>
                      <select
                        id={`assign-${dep.id}`}
                        value={current?.employee_id || ''}
                        disabled={!canManageStructure}
                        onChange={(e) => void handleAssignResponsible(dep.id, e.target.value)}
                        className="mt-1 w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white disabled:opacity-60"
                      >
                        <option value="">Sem titular fixo</option>
                        {deptEmployees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* QSA Partners */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Quadro Societário (QSA)
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {partners.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500">Nenhum sócio cadastrado.</div>
                ) : (
                  partners.map((pt) => (
                    <div
                      key={pt.id}
                      className="p-2.5 flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {pt.name}
                        </span>{' '}
                        <span className="text-slate-500">
                          ({pt.role} · {pt.share_pct}%)
                        </span>
                        <div className="font-mono text-[11px] text-slate-400">
                          CPF: {pt.cpf_masked || pt.cpf}
                        </div>
                      </div>
                      {user.role !== 'client_user' && (
                        <button
                          type="button"
                          onClick={() => void handleRemovePartner(pt.id)}
                          className="text-rose-500 hover:underline cursor-pointer"
                        >
                          Remover
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {user.role !== 'client_user' && (
                <form
                  onSubmit={handleAddPartner}
                  className="grid grid-cols-1 sm:grid-cols-4 gap-2"
                >
                  <input
                    type="text"
                    required
                    aria-label="Nome do sócio"
                    value={partnerName}
                    onChange={(e) => setPartnerName(e.target.value)}
                    placeholder="Nome do sócio"
                    className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    required
                    aria-label="CPF do sócio"
                    value={partnerCpf}
                    onChange={(e) => setPartnerCpf(maskCpf(e.target.value))}
                    maxLength={14}
                    placeholder="000.000.000-00"
                    className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                  />
                  <input
                    type="number"
                    min={1}
                    max={100}
                    aria-label="Percentual de quotas"
                    value={partnerShare}
                    onChange={(e) => setPartnerShare(Number(e.target.value))}
                    placeholder="% Quotas"
                    className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Adicionar</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Document Vault Permissions */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Permissões do Cliente no Cofre de Documentos</span>
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { key: 'can_view', label: 'Visualizar' },
                    { key: 'can_upload', label: 'Fazer Upload' },
                    { key: 'can_create_folder', label: 'Criar Pastas' },
                    { key: 'can_delete', label: 'Excluir' },
                  ] as const
                ).map((perm) => (
                  <label
                    key={perm.key}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={permissions[perm.key]}
                      disabled={user.role === 'client_user'}
                      onChange={(e) =>
                        void handleUpdatePermissions({ [perm.key]: e.target.checked })
                      }
                      className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-600 accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
                    />
                    <span>{perm.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Recent Vault Documents */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Documentos recentes no cofre</span>
                </h3>
                {onOpenVault && (
                  <button
                    type="button"
                    onClick={() => onOpenVault(activeClient.id)}
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Gerenciar cofre completo
                  </button>
                )}
              </div>

              {recentDocuments.length === 0 ? (
                <div className="px-3 py-4 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500 text-center">
                  Nenhum arquivo enviado ao cofre deste cliente ainda.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {recentDocuments.map((doc) => (
                    <div
                      key={doc.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {doc.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {formatBytes(doc.size)} · {doc.client_visible ? 'Visível ao cliente' : 'Uso interno'} ·{' '}
                          {formatShortDateTime(doc.modified_at)}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Baixar ${doc.name}`}
                        onClick={() => void api.downloadDocument(doc.id, doc.name)}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Quick Create Request Modal pre-bound to this client */}
      {showQuickReqModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateQuickRequest}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Nova Solicitação — {activeClient.trade_name || activeClient.legal_name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Roteada automaticamente conforme os titulares de departamento da conta.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar modal"
                onClick={() => setShowQuickReqModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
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
                  {requestTypes.map((rt) => (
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

            {selectedQuickType &&
              selectedQuickType.fields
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
                          setQuickFieldsData({ ...quickFieldsData, [field.key]: e.target.value })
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
                          setQuickFieldsData({ ...quickFieldsData, [field.key]: e.target.value })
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
                          setQuickFieldsData({ ...quickFieldsData, [field.key]: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    )}
                  </div>
                ))}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickReqModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingQuickReq}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
              >
                {creatingQuickReq ? 'Abrindo...' : 'Abrir Solicitação'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
