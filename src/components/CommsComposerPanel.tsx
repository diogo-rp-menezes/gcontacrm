import React, { useEffect, useMemo, useState } from 'react';
import { Eye, Mail, MessageCircle, Send, Users, User } from 'lucide-react';
import {
  buildContextFromClient,
  EMAIL_TEMPLATE_CATEGORIES,
  EMAIL_TEMPLATE_CATEGORY_LABELS,
  filterBulkTargetClients,
  getDefaultCompetenceLabel,
  renderEmailTemplate,
  TEMPLATE_VARIABLES,
  toggleAllSelectionIds,
  toggleSelectionId,
  validateBulkSendPayload,
} from '../lib/commsHub';
import type {
  BulkEmailSendPayload,
  Client,
  EmailTemplate,
  EmailTemplateCategory,
} from '../types/crm';

interface CommsComposerPanelProps {
  clients: Client[];
  templates: EmailTemplate[];
  officeName: string;
  selectedTemplateTrigger: { template: EmailTemplate; nonce: number } | null;
  sending: boolean;
  onSendSingle: (payload: {
    client_id?: string | null;
    template_id?: string | null;
    category: EmailTemplateCategory;
    channel: 'email' | 'whatsapp' | 'both';
    competence: string;
    to_email: string;
    to_phone: string;
    subject: string;
    body: string;
  }) => Promise<boolean>;
  onSendBulk: (payload: BulkEmailSendPayload) => Promise<boolean>;
}

export const CommsComposerPanel: React.FC<CommsComposerPanelProps> = ({
  clients,
  templates,
  officeName,
  selectedTemplateTrigger,
  sending,
  onSendSingle,
  onSendBulk,
}) => {
  const [mode, setMode] = useState<'bulk' | 'single'>('bulk');
  const [channel, setChannel] = useState<'email' | 'whatsapp' | 'both'>('email');
  const [templateId, setTemplateId] = useState('');
  const [category, setCategory] = useState<EmailTemplateCategory>('FISCAL');
  const [competence, setCompetence] = useState(getDefaultCompetenceLabel());
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Single-mode fields
  const [singleClientId, setSingleClientId] = useState('');
  const [toEmail, setToEmail] = useState('');
  const [toPhone, setToPhone] = useState('');

  // Bulk-mode fields
  const [regimeFilter, setRegimeFilter] = useState('ALL');
  const [clientSearch, setClientSearch] = useState('');
  const [selectedClientIds, setSelectedClientIds] = useState<Set<string>>(() => new Set());

  const activeTemplates = useMemo(() => templates.filter((t) => t.active), [templates]);

  const taxRegimes = useMemo(() => {
    const set = new Set<string>();
    for (const c of clients) {
      if (c.status !== 'inactive' && c.tax_regime) set.add(c.tax_regime);
    }
    return Array.from(set).sort();
  }, [clients]);

  const visibleBulkClients = useMemo(
    () => filterBulkTargetClients(clients, { taxRegime: regimeFilter, search: clientSearch }),
    [clients, regimeFilter, clientSearch],
  );

  const allVisibleBulkSelected =
    visibleBulkClients.length > 0 && visibleBulkClients.every((c) => selectedClientIds.has(c.id));

  // React to external "Usar no Disparo" click from Templates tab
  useEffect(() => {
    if (!selectedTemplateTrigger) return;
    const tpl = selectedTemplateTrigger.template;
    setTemplateId(tpl.id);
    setCategory(tpl.category);
    setSubject(tpl.subject);
    setBody(tpl.body);
    setMode('bulk');
    setErrorMsg(null);
  }, [selectedTemplateTrigger]);

  const handleTemplateSelect = (nextId: string) => {
    setTemplateId(nextId);
    setErrorMsg(null);
    const tpl = templates.find((t) => t.id === nextId);
    if (tpl) {
      setCategory(tpl.category);
      setSubject(tpl.subject);
      setBody(tpl.body);
    }
  };

  const previewClient = useMemo(() => {
    if (mode === 'single') {
      return clients.find((c) => c.id === singleClientId) || null;
    }
    const firstSelectedId = Array.from(selectedClientIds)[0];
    return (
      clients.find((c) => c.id === firstSelectedId) ||
      visibleBulkClients[0] ||
      clients[0] ||
      null
    );
  }, [mode, clients, singleClientId, selectedClientIds, visibleBulkClients]);

  const previewContext = useMemo(
    () => buildContextFromClient(previewClient, competence, officeName),
    [previewClient, competence, officeName],
  );

  const renderedPreviewSubject = useMemo(
    () => renderEmailTemplate(subject || 'Assunto do comunicado', previewContext, { singleLine: true }),
    [subject, previewContext],
  );

  const renderedPreviewBody = useMemo(
    () => renderEmailTemplate(body || 'Selecione um modelo ou escreva sua mensagem.', previewContext),
    [body, previewContext],
  );

  const handleInsertVariable = (token: string) => {
    setBody((prev) =>
      prev ? `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}` : token,
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === 'bulk') {
      const ids = Array.from(selectedClientIds);
      const check = validateBulkSendPayload({ clientIds: ids, subject, body });
      if (!check.valid) {
        setErrorMsg(check.error || 'Verifique os campos antes de disparar.');
        return;
      }
      const ok = await onSendBulk({
        client_ids: ids,
        template_id: templateId || null,
        category,
        channel: 'email',
        subject: subject.trim(),
        body: body.trim(),
        competence: competence.trim() || getDefaultCompetenceLabel(),
      });
      if (ok) {
        setSelectedClientIds(new Set());
      }
      return;
    }

    if ((channel === 'email' || channel === 'both') && !toEmail.trim()) {
      setErrorMsg('Informe o e-mail do destinatário.');
      return;
    }
    if ((channel === 'whatsapp' || channel === 'both') && !toPhone.trim()) {
      setErrorMsg('Informe o WhatsApp do destinatário (com DDD).');
      return;
    }
    if (subject.trim().length < 3 || body.trim().length < 10) {
      setErrorMsg('Informe assunto e mensagem completos.');
      return;
    }

    const ok = await onSendSingle({
      client_id: singleClientId || null,
      template_id: templateId || null,
      category,
      channel,
      competence: competence.trim() || getDefaultCompetenceLabel(),
      to_email: toEmail.trim(),
      to_phone: toPhone.trim(),
      subject: subject.trim(),
      body: body.trim(),
    });
    if (ok) {
      setToEmail('');
      setToPhone('');
      setSingleClientId('');
    }
  };

  return (
    <form
      data-testid="comms-composer"
      onSubmit={handleSubmit}
      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Mode Switch Header */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Send className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-xs font-bold text-slate-900 dark:text-white">
            Compositor de Comunicados
          </h2>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => {
              setMode('bulk');
              setChannel('email');
              setErrorMsg(null);
            }}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
              mode === 'bulk'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Users className="w-3 h-3" />
            <span>Em Lote</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('single');
              setErrorMsg(null);
            }}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
              mode === 'single'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <User className="w-3 h-3" />
            <span>Individual</span>
          </button>
        </div>
      </div>

      <div className="p-3.5 space-y-2.5">
        {/* Channel Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
            Canal de Envio
          </span>
          {mode === 'bulk' ? (
            <span
              title="Por segurança anti-ban do WhatsApp, disparos em lote utilizam apenas E-mail. Use o modo Individual para enviar mensagens pontuais por WhatsApp."
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
            >
              <Mail className="w-3 h-3 text-sky-500" />
              <span>Apenas E-mail no Lote (WhatsApp só no Individual)</span>
            </span>
          ) : (
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
              {(
                [
                  { id: 'email' as const, label: 'E-mail', icon: <Mail className="w-3 h-3" /> },
                  { id: 'whatsapp' as const, label: 'WhatsApp', icon: <MessageCircle className="w-3 h-3" /> },
                  { id: 'both' as const, label: 'Ambos', icon: <Send className="w-3 h-3" /> },
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChannel(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    channel === opt.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Template Selector + Category + Competence */}
        <div className="grid grid-cols-12 gap-2">
          <div className="col-span-6">
            <label
              htmlFor="comms-template-select"
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
            >
              Modelo Reutilizável
            </label>
            <select
              id="comms-template-select"
              value={templateId}
              onChange={(e) => handleTemplateSelect(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="">Selecionar modelo...</option>
              {activeTemplates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-3">
            <label
              htmlFor="comms-category-select"
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
            >
              Categoria
            </label>
            <select
              id="comms-category-select"
              value={category}
              onChange={(e) => setCategory(e.target.value as EmailTemplateCategory)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              {EMAIL_TEMPLATE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {EMAIL_TEMPLATE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-3">
            <label
              htmlFor="comms-competence-input"
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
            >
              Competência
            </label>
            <input
              id="comms-competence-input"
              type="text"
              value={competence}
              onChange={(e) => setCompetence(e.target.value)}
              placeholder="12/2026"
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Target Selection (Bulk vs Single) */}
        {mode === 'bulk' ? (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Destinatários ({selectedClientIds.size} selecionado(s))
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Filtrar clientes por regime tributário"
                  value={regimeFilter}
                  onChange={(e) => setRegimeFilter(e.target.value)}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-200"
                >
                  <option value="ALL">Todos os regimes</option>
                  {taxRegimes.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedClientIds((prev) =>
                      toggleAllSelectionIds(
                        prev,
                        visibleBulkClients.map((c) => c.id),
                      ),
                    )
                  }
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                >
                  {allVisibleBulkSelected ? 'Limpar' : 'Todos'}
                </button>
              </div>
            </div>

            {clients.length > 5 && (
              <input
                type="text"
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="Buscar cliente por nome ou e-mail..."
                className="w-full px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white"
              />
            )}

            <div
              data-testid="comms-bulk-client-list"
              className="max-h-[144px] overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            >
              {visibleBulkClients.length === 0 ? (
                <div className="p-3 text-center text-[11px] text-slate-500">
                  Nenhum cliente encontrado neste filtro.
                </div>
              ) : (
                visibleBulkClients.map((c) => {
                  const checked = selectedClientIds.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className="px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedClientIds((prev) => toggleSelectionId(prev, c.id))
                          }
                          className="h-3.5 w-3.5 rounded accent-emerald-600 dark:[color-scheme:dark] shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {c.trade_name || c.legal_name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {c.email}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                        {c.tax_regime}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="comms-single-client"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
              >
                Cliente (opcional)
              </label>
              <select
                id="comms-single-client"
                value={singleClientId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSingleClientId(id);
                  const found = clients.find((c) => c.id === id);
                  if (found) {
                    setToEmail(found.email || '');
                    setToPhone(found.phone || '');
                  }
                }}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="">Selecionar cliente...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.trade_name || c.legal_name}
                  </option>
                ))}
              </select>
            </div>
            {(channel === 'email' || channel === 'both') && (
              <div>
                <label
                  htmlFor="comms-single-email"
                  className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
                >
                  E-mail (Para) *
                </label>
                <input
                  id="comms-single-email"
                  type="email"
                  required={mode === 'single' && (channel === 'email' || channel === 'both')}
                  value={toEmail}
                  onChange={(e) => setToEmail(e.target.value)}
                  placeholder="cliente@empresa.com.br"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            )}
            {(channel === 'whatsapp' || channel === 'both') && (
              <div className={channel === 'both' ? 'sm:col-span-2' : ''}>
                <label
                  htmlFor="comms-single-phone"
                  className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
                >
                  WhatsApp (com DDD) *
                </label>
                <input
                  id="comms-single-phone"
                  type="text"
                  required={mode === 'single' && (channel === 'whatsapp' || channel === 'both')}
                  value={toPhone}
                  onChange={(e) => setToPhone(e.target.value)}
                  placeholder="Ex.: (11) 99999-8888"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            )}
          </div>
        )}

        {/* Subject */}
        <div>
          <label
            htmlFor="comms-subject-input"
            className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
          >
            Assunto *
          </label>
          <input
            id="comms-subject-input"
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Ex.: Guia DAS {{competencia}} disponível — {{cliente}}"
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
          />
        </div>

        {/* Message Body + Variable Quick Chips */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-1 mb-0.5">
            <label
              htmlFor="comms-body-input"
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300"
            >
              Mensagem *
            </label>
            <div className="flex flex-wrap items-center gap-1">
              {TEMPLATE_VARIABLES.slice(0, 4).map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => handleInsertVariable(v.token)}
                  title={`Inserir ${v.label}`}
                  className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500/50 text-[10px] font-mono text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {v.token}
                </button>
              ))}
            </div>
          </div>
          <textarea
            id="comms-body-input"
            rows={3}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Escreva o comunicado ou escolha um modelo reutilizável acima..."
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-none"
          />
        </div>

        {/* Collapsible Live Personalized Preview */}
        {showPreview && (
          <div
            data-testid="comms-live-preview"
            className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-1"
          >
            <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              <span>Prévia personalizada</span>
              <span className="text-emerald-700 dark:text-emerald-400">
                {previewClient ? previewClient.trade_name || previewClient.legal_name : 'Sem cliente'}
              </span>
            </div>
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              {renderedPreviewSubject}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap max-h-24 overflow-y-auto">
              {renderedPreviewBody}
            </p>
          </div>
        )}

        {errorMsg && (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {errorMsg}
          </p>
        )}

        {/* Submit + Preview Toggle */}
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="submit"
            data-testid="comms-submit-btn"
            disabled={sending}
            className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {sending
                ? 'Disparando...'
                : mode === 'bulk'
                  ? `Disparar para ${selectedClientIds.size} Cliente(s)`
                  : channel === 'whatsapp'
                    ? 'Enviar WhatsApp'
                    : channel === 'both'
                      ? 'Enviar E-mail + WhatsApp'
                      : 'Enviar E-mail'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{showPreview ? 'Ocultar' : 'Prévia'}</span>
          </button>
        </div>
      </div>
    </form>
  );
};
