import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Mail,
  MessageCircle,
  Paperclip,
  RefreshCw,
  Search,
  Settings,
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
import { formatIsoDateBr } from '../lib/domain';
import type {
  BulkEmailSendPayload,
  Client,
  EmailTemplate,
  EmailTemplateCategory,
  NativeHubOverview,
  OutboxEmail,
  UserProfile,
} from '../types/crm';
import { CommsComposerPanel } from './CommsComposerPanel';
import { CommsOutboxBulkBar } from './CommsOutboxBulkBar';

interface NativeHubViewProps {
  currentUser?: UserProfile | null;
  clients: Client[];
  onNavigate?: (view: string) => void;
  onToast: (msg: string) => void;
}

type OutboxStatusFilter = 'ALL' | 'smtp_sent' | 'outbox_stored' | 'failed';

export const NativeHubView: React.FC<NativeHubViewProps> = ({
  currentUser,
  clients,
  onNavigate,
  onToast,
}) => {
  const canManageSettings =
    currentUser?.role === 'admin' || Boolean(currentUser?.is_manager);

  const [overview, setOverview] = useState<NativeHubOverview | null>(null);
  const [outbox, setOutbox] = useState<OutboxEmail[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loading, setLoading] = useState(true);

  const [sendingEmail, setSendingEmail] = useState(false);

  // Outbox filters, selection & expandable preview
  const [statusFilter, setStatusFilter] = useState<OutboxStatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | EmailTemplateCategory>('ALL');
  const [clientFilter, setClientFilter] = useState<string>('ALL');
  const [outboxSearch, setOutboxSearch] = useState('');
  const [selectedOutboxIds, setSelectedOutboxIds] = useState<Set<string>>(() => new Set());
  const [expandedOutboxId, setExpandedOutboxId] = useState<string | null>(null);
  const [resendingBulk, setResendingBulk] = useState(false);
  const [resendingRowId, setResendingRowId] = useState<string | null>(null);

  const loadHub = async () => {
    setLoading(true);
    try {
      const [ov, ob, tpls] = await Promise.all([
        api.getNativeHubOverview(),
        api.getOutboxEmails(),
        api.listEmailTemplates(),
      ]);
      setOverview(ov);
      setOutbox(ob);
      setTemplates(tpls);
      setSelectedOutboxIds((prev) =>
        pruneSelectionIds(
          prev,
          ob.map((item) => item.id),
        ),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao carregar Comunicados');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHub();
  }, []);

  const summary = useMemo(
    () => summarizeCommsHub(outbox, templates, clients),
    [outbox, templates, clients],
  );

  const whatsappCount = useMemo(
    () => outbox.filter((o) => o.channel === 'whatsapp').length,
    [outbox],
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

  const handleSendSingle = async (payload: {
    client_id?: string | null;
    template_id?: string | null;
    category: EmailTemplateCategory;
    channel: 'email' | 'whatsapp' | 'both';
    competence: string;
    to_email: string;
    to_phone: string;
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
        to_email: payload.to_email || undefined,
        to_phone: payload.to_phone || undefined,
        channel: payload.channel,
        subject: renderedSubject,
        body: renderedBody,
        client_id: payload.client_id || undefined,
        template_id: payload.template_id || undefined,
        category: payload.category,
      });

      const refreshed = await api.getOutboxEmails();
      setOutbox(refreshed);
      if (sent.status === 'failed') {
        onToast(sent.error_message || 'Falha ao enviar comunicado.');
      } else if (payload.channel === 'whatsapp' && sent.provider === 'wa_me') {
        onToast('WhatsApp registrado na caixa de saída (modo manual wa.me).');
      } else {
        onToast(
          sent.status === 'smtp_sent'
            ? 'Comunicado enviado com sucesso!'
            : 'Comunicado registrado na Caixa de Saída!',
        );
      }
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao disparar comunicado');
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

  if (loading || !overview) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        Carregando Comunicados...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Clean Action-Only Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Comunicados
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Disparos individuais ou em lote por E-mail e WhatsApp com histórico centralizado de entregas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
              overview.config.smtp_configured
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            E-mail: {overview.config.smtp_configured ? 'SMTP Ativo' : 'Caixa Local'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
              overview.config.whatsapp_configured
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            WhatsApp:{' '}
            {overview.config.whatsapp_configured
              ? overview.config.whatsapp_provider === 'evolution_api'
                ? 'Evolution API'
                : 'Meta Cloud'
              : 'Manual'}
          </span>
          {canManageSettings && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-amber-500" />
              <span>Configurar SMTP / WhatsApp</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact 3-Metric KPI Strip */}
      <div
        data-testid="comms-kpi-strip"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3"
      >
        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Comunicados Disparados
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.totalSent}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {summary.totalSent - whatsappCount} e-mail(s) · {whatsappCount} WhatsApp
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Entregas Externas Confirmadas
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {summary.smtpSent}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {summary.localStored} registrado(s) · {summary.failed} falha(s)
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
              de {summary.totalClients} na carteira · {summary.activeTemplates} modelo(s)
            </span>
          </div>
        </div>
      </div>

      {/* Main Action Grid: Composer + Outbox */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 xl:sticky xl:top-4">
          <CommsComposerPanel
            clients={clients}
            templates={templates}
            officeName={overview.config.office_name}
            selectedTemplateTrigger={null}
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
                  placeholder="Buscar por assunto, cliente, e-mail ou WhatsApp..."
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
                    : 'Use o compositor ao lado para disparar comunicados por E-mail ou WhatsApp.'}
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
                      <th className="py-2.5 px-2 w-24">Status</th>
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
                      const isWa = msg.channel === 'whatsapp';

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
                              <div className="flex items-center gap-1.5">
                                {isWa ? (
                                  <MessageCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                ) : (
                                  <Mail className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                )}
                                <span className="font-semibold text-slate-900 dark:text-white leading-snug line-clamp-1">
                                  {msg.subject}
                                </span>
                                {msg.attachment_name && (
                                  <span
                                    title={`Anexo: ${msg.attachment_name}`}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-semibold shrink-0"
                                  >
                                    <Paperclip className="w-2.5 h-2.5" />
                                    PDF
                                  </span>
                                )}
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
                                {!isWa && (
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
                                )}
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
                                      {msg.attachment_name && (
                                        <>
                                          <span className="mx-1.5">·</span>
                                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                                            Anexo:
                                          </span>{' '}
                                          {msg.attachment_name}
                                        </>
                                      )}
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
                                  {msg.error_message && (
                                    <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-300">
                                      {msg.error_message}
                                    </div>
                                  )}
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
    </div>
  );
};
