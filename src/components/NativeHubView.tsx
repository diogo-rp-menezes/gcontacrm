import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Database,
  FileText,
  FolderPlus,
  Mail,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  buildContextFromClient,
  EMAIL_TEMPLATE_CATEGORIES,
  EMAIL_TEMPLATE_CATEGORY_LABELS,
  filterOutboxEmails,
  formatBulkResendResultMessage,
  formatBulkSendResultMessage,
  pruneSelectionIds,
  renderEmailTemplate,
  summarizeCommsHub,
  toggleAllSelectionIds,
  toggleSelectionId,
} from '../lib/commsHub';
import {
  formatIsoDateBr,
  resolveThemeIsDark,
  type ThemePreference,
} from '../lib/domain';
import type {
  BulkEmailSendPayload,
  Client,
  EmailTemplate,
  EmailTemplateCategory,
  EmailTemplatePayload,
  NativeDiagnosticsResult,
  NativeHubOverview,
  OfficeConfig,
  OutboxEmail,
  VaultProvisionPreview,
} from '../types/crm';
import { CommsComposerPanel } from './CommsComposerPanel';
import { CommsOutboxBulkBar } from './CommsOutboxBulkBar';
import { EmailTemplatesPanel } from './EmailTemplatesPanel';

interface NativeHubViewProps {
  clients: Client[];
  themePreference?: ThemePreference;
  onChangeThemePreference?: (pref: ThemePreference) => void;
  onToast: (msg: string) => void;
  onDataReset?: () => void;
}

type HubTab = 'comms' | 'templates' | 'agenda' | 'config';
type OutboxStatusFilter = 'ALL' | 'smtp_sent' | 'outbox_stored' | 'failed';

export const NativeHubView: React.FC<NativeHubViewProps> = ({
  clients,
  themePreference = 'light',
  onChangeThemePreference,
  onToast,
  onDataReset,
}) => {
  const [overview, setOverview] = useState<NativeHubOverview | null>(null);
  const [diagnostics, setDiagnostics] = useState<NativeDiagnosticsResult | null>(null);
  const [outbox, setOutbox] = useState<OutboxEmail[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [vaultPreview, setVaultPreview] = useState<VaultProvisionPreview | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<HubTab>('comms');

  // Composer & Template handoff
  const [selectedTemplateTrigger, setSelectedTemplateTrigger] = useState<{
    template: EmailTemplate;
    nonce: number;
  } | null>(null);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Outbox filters, selection & expandable preview
  const [statusFilter, setStatusFilter] = useState<OutboxStatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | EmailTemplateCategory>('ALL');
  const [clientFilter, setClientFilter] = useState<string>('ALL');
  const [outboxSearch, setOutboxSearch] = useState('');
  const [selectedOutboxIds, setSelectedOutboxIds] = useState<Set<string>>(() => new Set());
  const [expandedOutboxId, setExpandedOutboxId] = useState<string | null>(null);
  const [resendingBulk, setResendingBulk] = useState(false);
  const [resendingRowId, setResendingRowId] = useState<string | null>(null);

  // Config & utilities state
  const [cfgForm, setCfgForm] = useState<Partial<OfficeConfig> & { smtp_pass?: string }>({});
  const [savingConfig, setSavingConfig] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [copiedIcal, setCopiedIcal] = useState(false);

  const loadHub = async () => {
    setLoading(true);
    try {
      const [ov, diag, ob, tpls, vp] = await Promise.all([
        api.getNativeHubOverview(),
        api.runNativeDiagnostics(),
        api.getOutboxEmails(),
        api.listEmailTemplates(),
        api.previewVaultProvision(),
      ]);
      setOverview(ov);
      setDiagnostics(diag);
      setOutbox(ob);
      setTemplates(tpls);
      setVaultPreview(vp);
      setCfgForm(ov.config);
      setSelectedOutboxIds((prev) =>
        pruneSelectionIds(
          prev,
          ob.map((item) => item.id),
        ),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao carregar Central de Comunicação');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHub();
  }, []);

  const summary = useMemo(
    () => summarizeCommsHub(outbox, templates, clients),
    [outbox, templates, clients],
  );

  const filteredOutbox = useMemo(
    () =>
      filterOutboxEmails(outbox, {
        status: statusFilter,
        category: categoryFilter,
        clientId: clientFilter,
        search: outboxSearch,
      }),
    [outbox, statusFilter, categoryFilter, clientFilter, outboxSearch],
  );

  const visibleOutboxIds = useMemo(() => filteredOutbox.map((m) => m.id), [filteredOutbox]);
  const allVisibleOutboxSelected =
    visibleOutboxIds.length > 0 && visibleOutboxIds.every((id) => selectedOutboxIds.has(id));

  const hasOutboxFilters =
    statusFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    clientFilter !== 'ALL' ||
    outboxSearch.trim().length > 0;

  const refreshTemplatesQuietly = async () => {
    try {
      const latest = await api.listEmailTemplates();
      setTemplates(latest);
    } catch {
      // ignore non-critical refresh failure
    }
  };

  const handleRunDiagnostics = async () => {
    try {
      const res = await api.runNativeDiagnostics();
      setDiagnostics(res);
      onToast('Verificação dos serviços do escritório concluída!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha na verificação');
    }
  };

  const handleSendSingle = async (payload: {
    client_id?: string | null;
    template_id?: string | null;
    category: EmailTemplateCategory;
    competence: string;
    to_email: string;
    subject: string;
    body: string;
  }): Promise<boolean> => {
    setSendingEmail(true);
    try {
      const targetClient = payload.client_id
        ? clients.find((c) => c.id === payload.client_id) || null
        : null;
      const ctx = buildContextFromClient(
        targetClient,
        payload.competence,
        overview?.config.office_name,
      );
      const renderedSubject = renderEmailTemplate(payload.subject, ctx, { singleLine: true });
      const renderedBody = renderEmailTemplate(payload.body, ctx);

      const sent = await api.sendOutboxEmail({
        to_email: payload.to_email,
        subject: renderedSubject,
        body: renderedBody,
        client_id: payload.client_id || undefined,
        template_id: payload.template_id || undefined,
        category: payload.category,
      });
      setOutbox((prev) => [sent, ...prev]);
      if (payload.template_id) await refreshTemplatesQuietly();
      onToast(
        sent.provider === 'smtp'
          ? 'E-mail enviado com sucesso!'
          : 'Comunicado registrado na Caixa de Saída!',
      );
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao disparar e-mail');
      return false;
    } finally {
      setSendingEmail(false);
    }
  };

  const handleSendBulk = async (payload: BulkEmailSendPayload): Promise<boolean> => {
    setSendingEmail(true);
    try {
      const res = await api.bulkSendOutboxEmails(payload);
      if (res.sent.length > 0) {
        setOutbox((prev) => [...res.sent, ...prev]);
      }
      if (payload.template_id) await refreshTemplatesQuietly();
      onToast(formatBulkSendResultMessage(res));
      return res.sent_count > 0;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao disparar comunicados em lote');
      return false;
    } finally {
      setSendingEmail(false);
    }
  };

  const handleResendSingle = async (id: string) => {
    setResendingRowId(id);
    try {
      const updated = await api.resendOutboxEmail(id);
      setOutbox((prev) => prev.map((item) => (item.id === id ? updated : item)));
      onToast('Comunicado reprocessado com sucesso!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao reenviar comunicado');
    } finally {
      setResendingRowId(null);
    }
  };

  const handleBulkResend = async () => {
    const ids = Array.from(selectedOutboxIds);
    if (ids.length === 0) return;
    setResendingBulk(true);
    try {
      const res = await api.bulkResendOutboxEmails(ids);
      if (res.resent.length > 0) {
        const byId = new Map(res.resent.map((item) => [item.id, item]));
        setOutbox((prev) => prev.map((item) => byId.get(item.id) || item));
      }
      setSelectedOutboxIds(new Set());
      onToast(formatBulkResendResultMessage(res));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao reenviar comunicados selecionados');
    } finally {
      setResendingBulk(false);
    }
  };

  const handleCreateTemplate = async (
    payload: EmailTemplatePayload,
  ): Promise<EmailTemplate | null> => {
    setSavingTemplate(true);
    try {
      const created = await api.createEmailTemplate(payload);
      setTemplates((prev) => [created, ...prev]);
      onToast(`Modelo "${created.name}" criado com sucesso!`);
      return created;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao criar modelo');
      return null;
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleUpdateTemplate = async (
    id: string,
    payload: EmailTemplatePayload,
  ): Promise<EmailTemplate | null> => {
    setSavingTemplate(true);
    try {
      const updated = await api.updateEmailTemplate(id, payload);
      setTemplates((prev) => prev.map((t) => (t.id === id ? updated : t)));
      onToast(`Modelo "${updated.name}" atualizado!`);
      return updated;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao atualizar modelo');
      return null;
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    setSavingTemplate(true);
    try {
      await api.deleteEmailTemplate(id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      onToast('Modelo removido com sucesso.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao excluir modelo');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleUseTemplateInComposer = (tpl: EmailTemplate) => {
    setSelectedTemplateTrigger({ template: tpl, nonce: Date.now() });
    setActiveTab('comms');
    onToast(`Modelo "${tpl.name}" carregado no compositor.`);
  };

  const handleProvisionVault = async () => {
    setProvisioning(true);
    try {
      const res = await api.executeVaultProvision();
      setVaultPreview(res.preview);
      onToast(`${res.folders_created} pasta(s) padrão criada(s) no cofre de documentos!`);
      await loadHub();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao criar pastas padrão');
    } finally {
      setProvisioning(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const updated = await api.updateOfficeConfig(cfgForm);
      setCfgForm(updated);
      if (overview) setOverview({ ...overview, config: updated });
      onToast('Configurações do escritório atualizadas!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar configuração');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleResetDemo = async () => {
    setResettingDemo(true);
    try {
      await api.resetDemoDatabase();
      onToast('Dados de demonstração restaurados com sucesso!');
      await loadHub();
      onDataReset?.();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao restaurar dados de demonstração');
    } finally {
      setResettingDemo(false);
    }
  };

  const copyIcalFeed = () => {
    if (!overview) return;
    const path = overview.ical_feed_path || overview.config.ical_feed_path;
    const url = `${window.location.origin}${path}`;
    navigator.clipboard.writeText(url);
    setCopiedIcal(true);
    setTimeout(() => setCopiedIcal(false), 2000);
    onToast('Link de sincronização da agenda copiado!');
  };

  if (loading || !overview) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        Carregando Central de Comunicação e Agenda...
      </div>
    );
  }

  const icalUrl = `${window.location.origin}${overview.ical_feed_path || overview.config.ical_feed_path}`;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Comunicação e Agenda
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Modelos reutilizáveis, disparos personalizados em lote, caixa de saída e sincronização da agenda fiscal.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRunDiagnostics}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5 text-emerald-500" />
            <span>Atualizar Status</span>
          </button>
          <button
            type="button"
            onClick={handleResetDemo}
            disabled={resettingDemo}
            className="px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            <span>{resettingDemo ? 'Restaurando...' : 'Restaurar Dados'}</span>
          </button>
        </div>
      </div>

      {/* Compact 4-Metric KPI Strip */}
      <div
        data-testid="comms-kpi-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Comunicados Enviados
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.totalSent}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {summary.smtpSent > 0
                ? `${summary.smtpSent} servidor · ${summary.localStored} caixa`
                : `${summary.localStored} na caixa de saída`}
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Modelos Ativos
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {summary.activeTemplates}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              de {summary.totalTemplates} cadastrado(s)
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Clientes Alcançáveis
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.reachableClients}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              de {summary.totalClients} na carteira
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Agenda Fiscal
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {overview.stats.open_fiscal_tasks ?? 0}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              tarefa(s) aberta(s) · iCal ativo
            </span>
          </div>
        </div>
      </div>

      {/* ARIA Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Seções de Comunicação e Agenda"
        className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'comms'}
          onClick={() => setActiveTab('comms')}
          className={`pb-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            activeTab === 'comms'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Mail className="w-3.5 h-3.5" />
          <span>Disparos e Caixa de Saída ({outbox.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'templates'}
          onClick={() => setActiveTab('templates')}
          className={`pb-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            activeTab === 'templates'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Modelos de E-mail ({templates.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'agenda'}
          onClick={() => setActiveTab('agenda')}
          className={`pb-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            activeTab === 'agenda'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Agenda e Pastas</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'config'}
          onClick={() => setActiveTab('config')}
          className={`pb-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            activeTab === 'config'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Configurações</span>
        </button>
      </div>

      {/* TAB 1: Disparos e Caixa de Saída */}
      {activeTab === 'comms' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-5 xl:sticky xl:top-4">
            <CommsComposerPanel
              clients={clients}
              templates={templates}
              officeName={overview.config.office_name}
              selectedTemplateTrigger={selectedTemplateTrigger}
              sending={sendingEmail}
              onSendSingle={handleSendSingle}
              onSendBulk={handleSendBulk}
            />
          </div>

          <div className="xl:col-span-7 space-y-3 min-w-0">
            {/* Filter Toolbar */}
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { key: 'ALL', label: `Todos (${outbox.length})` },
                      { key: 'smtp_sent', label: `Enviados (${summary.smtpSent})` },
                      { key: 'outbox_stored', label: `Registrados (${summary.localStored})` },
                      { key: 'failed', label: `Falhas (${summary.failed})` },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setStatusFilter(item.key)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                        statusFilter === item.key
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {hasOutboxFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('ALL');
                      setCategoryFilter('ALL');
                      setClientFilter('ALL');
                      setOutboxSearch('');
                    }}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Limpar filtros</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <div className="sm:col-span-6 relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={outboxSearch}
                    onChange={(e) => setOutboxSearch(e.target.value)}
                    placeholder="Buscar por assunto, cliente ou e-mail..."
                    aria-label="Buscar comunicados na caixa de saída"
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-3">
                  <select
                    aria-label="Filtrar caixa de saída por categoria"
                    value={categoryFilter}
                    onChange={(e) =>
                      setCategoryFilter(e.target.value as 'ALL' | EmailTemplateCategory)
                    }
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="ALL">Todas categorias</option>
                    {EMAIL_TEMPLATE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {EMAIL_TEMPLATE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <select
                    aria-label="Filtrar caixa de saída por cliente"
                    value={clientFilter}
                    onChange={(e) => setClientFilter(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="ALL">Todos clientes</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.trade_name || c.legal_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Bulk Resend Bar */}
            <CommsOutboxBulkBar
              selectedCount={selectedOutboxIds.size}
              busy={resendingBulk}
              onResendSelected={handleBulkResend}
              onClearSelection={() => setSelectedOutboxIds(new Set())}
            />

            {/* Dense Outbox Table */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              {filteredOutbox.length === 0 ? (
                <div className="p-10 text-center space-y-1">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Nenhum comunicado encontrado
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {hasOutboxFilters
                      ? 'Ajuste ou limpe os filtros para visualizar outros envios.'
                      : 'Use o compositor ao lado para disparar comunicados individuais ou em lote.'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table
                    data-testid="comms-outbox-table"
                    className="w-full text-left border-collapse"
                  >
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pl-3 pr-2 w-8">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todos os comunicados visíveis"
                            checked={allVisibleOutboxSelected}
                            onChange={() =>
                              setSelectedOutboxIds((prev) =>
                                toggleAllSelectionIds(prev, visibleOutboxIds),
                              )
                            }
                            className="h-3.5 w-3.5 rounded accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-2">Comunicado / Destinatário</th>
                        <th className="py-2.5 px-2 w-20">Status</th>
                        <th className="py-2.5 px-2 w-20 whitespace-nowrap">Data</th>
                        <th className="py-2.5 pl-2 pr-3 text-right w-28">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {filteredOutbox.map((msg) => {
                        const checked = selectedOutboxIds.has(msg.id);
                        const expanded = expandedOutboxId === msg.id;
                        const catKey = (msg.category || 'GERAL') as EmailTemplateCategory;
                        const catLabel = EMAIL_TEMPLATE_CATEGORY_LABELS[catKey] || 'Geral';

                        return (
                          <React.Fragment key={msg.id}>
                            <tr
                              className={`transition-colors ${
                                checked
                                  ? 'bg-emerald-50/60 dark:bg-emerald-950/20'
                                  : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <td className="py-2.5 pl-3 pr-2 align-top">
                                <input
                                  type="checkbox"
                                  aria-label={`Selecionar comunicado ${msg.subject}`}
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedOutboxIds((prev) =>
                                      toggleSelectionId(prev, msg.id),
                                    )
                                  }
                                  className="mt-0.5 h-3.5 w-3.5 rounded accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
                                />
                              </td>

                              <td
                                className="py-2.5 px-2 align-top cursor-pointer"
                                onClick={() =>
                                  setExpandedOutboxId((prev) => (prev === msg.id ? null : msg.id))
                                }
                              >
                                <div className="font-semibold text-slate-900 dark:text-white leading-snug line-clamp-1">
                                  {msg.subject}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="font-medium text-slate-700 dark:text-slate-300">
                                    {msg.client_name || msg.to_email}
                                  </span>
                                  {msg.client_name && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="truncate max-w-[180px]">{msg.to_email}</span>
                                    </>
                                  )}
                                  <span aria-hidden="true">·</span>
                                  <span>{catLabel}</span>
                                </div>
                              </td>

                              <td className="py-2.5 px-2 align-top whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                                    msg.status === 'smtp_sent'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : msg.status === 'failed'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-sky-700 dark:text-sky-400'
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      msg.status === 'smtp_sent'
                                        ? 'bg-emerald-500'
                                        : msg.status === 'failed'
                                          ? 'bg-rose-500'
                                          : 'bg-sky-500'
                                    }`}
                                  />
                                  <span>
                                    {msg.status === 'smtp_sent'
                                      ? 'Enviado'
                                      : msg.status === 'failed'
                                        ? 'Falha'
                                        : 'Registrado'}
                                  </span>
                                </span>
                              </td>

                              <td className="py-2.5 px-2 align-top whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                                {formatIsoDateBr(msg.sent_at)}
                              </td>

                              <td className="py-2.5 pl-2 pr-3 align-top text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedOutboxId((prev) =>
                                        prev === msg.id ? null : msg.id,
                                      )
                                    }
                                    aria-label={expanded ? 'Ocultar mensagem' : 'Ver mensagem'}
                                    className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                    title={expanded ? 'Ocultar mensagem' : 'Ver mensagem'}
                                  >
                                    {expanded ? (
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={resendingRowId === msg.id}
                                    onClick={() => handleResendSingle(msg.id)}
                                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={`w-3 h-3 ${
                                        resendingRowId === msg.id ? 'animate-spin' : ''
                                      }`}
                                    />
                                    <span>Reenviar</span>
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {expanded && (
                              <tr className="bg-slate-50/70 dark:bg-slate-950/50">
                                <td colSpan={5} className="px-4 py-3">
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                      <div>
                                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                                          Enviado por:
                                        </span>{' '}
                                        {msg.sent_by}
                                        {msg.template_name && (
                                          <>
                                            <span className="mx-1.5">·</span>
                                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                                              Modelo:
                                            </span>{' '}
                                            {msg.template_name}
                                          </>
                                        )}
                                      </div>
                                      <span className="font-mono">{msg.to_email}</span>
                                    </div>
                                    <pre className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
                                      {msg.body}
                                    </pre>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Modelos de E-mail */}
      {activeTab === 'templates' && (
        <EmailTemplatesPanel
          templates={templates}
          clients={clients}
          officeName={overview.config.office_name}
          saving={savingTemplate}
          onCreate={handleCreateTemplate}
          onUpdate={handleUpdateTemplate}
          onDelete={handleDeleteTemplate}
          onUseTemplate={handleUseTemplateInComposer}
        />
      )}

      {/* TAB 3: Agenda e Pastas */}
      {activeTab === 'agenda' && (
        <div className="space-y-5">
          {/* Calendar Subscription Feed */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Link de Sincronização da Agenda Fiscal (iCal)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Assine este link no Outlook, Google Agenda, Apple Calendar ou celular para sincronizar
              automaticamente todos os vencimentos fiscais do escritório.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                readOnly
                value={icalUrl}
                aria-label="Link iCal da agenda fiscal"
                className="flex-1 min-w-[260px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-xs text-slate-800 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={copyIcalFeed}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedIcal ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedIcal ? 'Copiado' : 'Copiar Link da Agenda'}</span>
              </button>
            </div>
          </div>

          {/* Standard Vault Folders */}
          {vaultPreview && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Padronização Automática de Pastas dos Clientes
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Garante as pastas contábeis padrão ({vaultPreview.standard_folders.join(', ')}) no Cofre de Documentos.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleProvisionVault}
                  disabled={provisioning}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>
                    {provisioning
                      ? 'Criando pastas...'
                      : `Criar Pastas Faltantes (${vaultPreview.total_to_create})`}
                  </span>
                </button>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {vaultPreview.items.map((item) => (
                  <div
                    key={item.client_id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-950/40"
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {item.client_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.existing_count} pasta(s) raiz existente(s)
                      </div>
                    </div>
                    {item.missing_folders.length === 0 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Estrutura completa</span>
                      </span>
                    ) : (
                      <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                        Faltando: {item.missing_folders.join(', ')}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Diagnostics Grid */}
          {diagnostics && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {diagnostics.services.map((svc) => (
                <div
                  key={svc.key}
                  className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {svc.name}
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        svc.status === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : svc.status === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {svc.status === 'ok' ? 'Ativo' : svc.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {svc.detail}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Configurações */}
      {activeTab === 'config' && (
        <div className="space-y-5 max-w-3xl">
          {/* System Appearance & Auto Theme by OS Clock */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-emerald-500" />
                  <span>Aparência e Tema Automático por Horário</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Configure a alternância automática entre o tema claro (06:00 às 17:59) e o tema
                  escuro (18:00 às 05:59) com base no horário do sistema.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200">
                {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ·{' '}
                {resolveThemeIsDark(themePreference, new Date()) ? 'Modo Escuro' : 'Modo Claro'}
              </span>
            </div>

            <label className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3 cursor-pointer">
              <div className="text-xs">
                <div className="font-bold text-slate-900 dark:text-white">
                  Alternar automaticamente o tema pelo horário do sistema
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Ativa o tema claro durante o dia e muda automaticamente para o tema escuro à noite.
                </div>
              </div>
              <input
                type="checkbox"
                checked={themePreference === 'auto_time'}
                onChange={(e) => {
                  const nextPref: ThemePreference = e.target.checked
                    ? 'auto_time'
                    : resolveThemeIsDark(themePreference, new Date())
                      ? 'dark'
                      : 'light';
                  onChangeThemePreference?.(nextPref);
                  onToast(
                    nextPref === 'auto_time'
                      ? 'Alternância automática por horário do sistema ativada!'
                      : 'Alternância automática de tema desativada.',
                  );
                }}
                className="w-4 h-4 accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => {
                  onChangeThemePreference?.('light');
                  onToast('Tema Claro fixado nas configurações.');
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  themePreference === 'light'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  <Sun className="w-4 h-4 text-amber-500" />
                  <span>Tema Claro</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Mantém sempre a aparência clara.
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onChangeThemePreference?.('dark');
                  onToast('Tema Escuro fixado nas configurações.');
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  themePreference === 'dark'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  <Moon className="w-4 h-4 text-sky-400" />
                  <span>Tema Escuro</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Mantém sempre a aparência escura.
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onChangeThemePreference?.('auto_time');
                  onToast('Tema Automático por horário do sistema ativado!');
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  themePreference === 'auto_time'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  <Clock className="w-4 h-4 text-emerald-500" />
                  <span>Automático (Horário)</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Claro das 06h às 18h e Escuro das 18h às 06h.
                </div>
              </button>
            </div>
          </div>

          <form
            onSubmit={handleSaveConfig}
            className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Dados do Escritório e Configuração de Envio de E-mails
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nome do Escritório Contábil
                </label>
                <input
                  type="text"
                  value={cfgForm.office_name || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, office_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  E-mail Institucional / Remetente Padrão
                </label>
                <input
                  type="email"
                  value={cfgForm.office_email || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, office_email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Servidor de E-mail (opcional)
                </label>
                <input
                  type="text"
                  value={cfgForm.smtp_host || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, smtp_host: e.target.value })}
                  placeholder="mail.seuprovedor.com.br"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Porta do Servidor
                </label>
                <input
                  type="number"
                  value={cfgForm.smtp_port ?? 587}
                  onChange={(e) => setCfgForm({ ...cfgForm, smtp_port: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Usuário do E-mail
                </label>
                <input
                  type="text"
                  value={cfgForm.smtp_user || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, smtp_user: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Senha do E-mail (deixe em branco para manter)
                </label>
                <input
                  type="password"
                  value={cfgForm.smtp_pass || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, smtp_pass: e.target.value })}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Assinatura Padrão dos E-mails Fiscais
              </label>
              <input
                type="text"
                value={cfgForm.default_email_signature || ''}
                onChange={(e) =>
                  setCfgForm({ ...cfgForm, default_email_signature: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfgForm.demo_mode)}
                  onChange={(e) => setCfgForm({ ...cfgForm, demo_mode: e.target.checked })}
                  className="h-3.5 w-3.5 rounded accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
                />
                <span>Habilitar Modo Demonstração (permite acesso rápido para testes)</span>
              </label>

              <button
                type="submit"
                disabled={savingConfig}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {savingConfig ? 'Salvando...' : 'Salvar Configurações'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
