import React, { useEffect, useMemo, useState } from 'react';
import { Eye, FileText, Plus, Save, Send, Trash2 } from 'lucide-react';
import {
  buildContextFromClient,
  EMAIL_TEMPLATE_CATEGORIES,
  EMAIL_TEMPLATE_CATEGORY_LABELS,
  getDefaultCompetenceLabel,
  renderEmailTemplate,
  TEMPLATE_VARIABLES,
  validateTemplatePayload,
} from '../lib/commsHub';
import type {
  Client,
  EmailTemplate,
  EmailTemplateCategory,
  EmailTemplatePayload,
} from '../types/crm';

interface EmailTemplatesPanelProps {
  templates: EmailTemplate[];
  clients: Client[];
  officeName: string;
  saving: boolean;
  onCreate: (payload: EmailTemplatePayload) => Promise<EmailTemplate | null>;
  onUpdate: (id: string, payload: EmailTemplatePayload) => Promise<EmailTemplate | null>;
  onDelete: (id: string) => Promise<void>;
  onUseTemplate: (template: EmailTemplate) => void;
}

export const EmailTemplatesPanel: React.FC<EmailTemplatesPanelProps> = ({
  templates,
  clients,
  officeName,
  saving,
  onCreate,
  onUpdate,
  onDelete,
  onUseTemplate,
}) => {
  const [catFilter, setCatFilter] = useState<'ALL' | EmailTemplateCategory>('ALL');
  const [selectedId, setSelectedId] = useState<string | 'NEW'>(templates[0]?.id || 'NEW');

  const [name, setName] = useState('');
  const [category, setCategory] = useState<EmailTemplateCategory>('FISCAL');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [active, setActive] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredTemplates = useMemo(() => {
    if (catFilter === 'ALL') return templates;
    return templates.filter((t) => t.category === catFilter);
  }, [templates, catFilter]);

  const selectedTemplate = useMemo(
    () => (selectedId === 'NEW' ? null : templates.find((t) => t.id === selectedId) || null),
    [templates, selectedId],
  );

  useEffect(() => {
    if (selectedId !== 'NEW' && !selectedTemplate) {
      if (templates.length > 0) setSelectedId(templates[0].id);
      else setSelectedId('NEW');
    }
  }, [selectedId, selectedTemplate, templates]);

  useEffect(() => {
    setErrorMsg(null);
    if (selectedTemplate) {
      setName(selectedTemplate.name);
      setCategory(selectedTemplate.category);
      setSubject(selectedTemplate.subject);
      setBody(selectedTemplate.body);
      setActive(selectedTemplate.active);
    } else if (selectedId === 'NEW') {
      setName('');
      setCategory('FISCAL');
      setSubject('');
      setBody('');
      setActive(true);
    }
  }, [selectedTemplate?.id, selectedId]);

  const sampleClient = useMemo(
    () => clients.find((c) => c.status !== 'inactive') || clients[0] || null,
    [clients],
  );

  const previewCtx = useMemo(
    () => buildContextFromClient(sampleClient, getDefaultCompetenceLabel(), officeName),
    [sampleClient, officeName],
  );

  const previewSubject = useMemo(
    () => renderEmailTemplate(subject || 'Assunto do comunicado', previewCtx, { singleLine: true }),
    [subject, previewCtx],
  );

  const previewBody = useMemo(
    () => renderEmailTemplate(body || 'Escreva a mensagem do modelo acima para ver a prévia.', previewCtx),
    [body, previewCtx],
  );

  const handleStartNew = () => {
    setSelectedId('NEW');
    setName('');
    setCategory('FISCAL');
    setSubject('');
    setBody('');
    setActive(true);
    setErrorMsg(null);
  };

  const handleInsertToken = (token: string) => {
    setBody((prev) => (prev ? `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}` : token));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: EmailTemplatePayload = {
      name: name.trim(),
      category,
      subject: subject.trim(),
      body: body.trim(),
      active,
    };
    const check = validateTemplatePayload(payload);
    if (!check.valid) {
      setErrorMsg(check.error || 'Verifique os campos do modelo.');
      return;
    }
    setErrorMsg(null);
    if (selectedTemplate) {
      const updated = await onUpdate(selectedTemplate.id, payload);
      if (updated) setSelectedId(updated.id);
    } else {
      const created = await onCreate(payload);
      if (created) setSelectedId(created.id);
    }
  };

  return (
    <div data-testid="comms-templates-panel" className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Catalog */}
      <div className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold text-slate-900 dark:text-white">
              Catálogo de Modelos
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {templates.length} modelo(s) disponível(is)
            </p>
          </div>
          <button
            type="button"
            onClick={handleStartNew}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Novo Modelo</span>
          </button>
        </div>

        {/* Category Filter Chips */}
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5 bg-slate-50/60 dark:bg-slate-950/40">
          <button
            type="button"
            onClick={() => setCatFilter('ALL')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
              catFilter === 'ALL'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            Todos ({templates.length})
          </button>
          {EMAIL_TEMPLATE_CATEGORIES.map((cat) => {
            const count = templates.filter((t) => t.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCatFilter(cat)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  catFilter === cat
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {EMAIL_TEMPLATE_CATEGORY_LABELS[cat]} ({count})
              </button>
            );
          })}
        </div>

        {/* Templates List */}
        <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
          {filteredTemplates.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum modelo nesta categoria. Clique em &quot;Novo Modelo&quot; para criar.
            </div>
          ) : (
            filteredTemplates.map((tpl) => {
              const isSelected = selectedId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  onClick={() => setSelectedId(tpl.id)}
                  className={`p-3.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/25'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <h3 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {tpl.name}
                      </h3>
                    </div>
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        tpl.active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {tpl.active ? 'Ativo' : 'Inativo'}
                    </span>
                  </div>

                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1">
                    {tpl.subject}
                  </p>

                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {EMAIL_TEMPLATE_CATEGORY_LABELS[tpl.category]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{tpl.usage_count} uso(s)</span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUseTemplate(tpl);
                      }}
                      className="px-2.5 py-1 rounded-md border border-emerald-600/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/10 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>Usar no Disparo</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Editor + Live Preview */}
      <div className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {selectedTemplate ? selectedTemplate.name : 'Criar Novo Modelo de Comunicado'}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Use variáveis dinâmicas para personalizar cada e-mail automaticamente por cliente.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              form="email-template-editor"
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Salvando...' : 'Salvar Modelo'}</span>
            </button>
            {selectedTemplate && (
              <>
                <button
                  type="button"
                  onClick={() => onUseTemplate(selectedTemplate)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Usar</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onDelete(selectedTemplate.id)}
                  aria-label={`Excluir modelo ${selectedTemplate.name}`}
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  title="Excluir modelo"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        <form id="email-template-editor" onSubmit={handleSubmit} className="p-4 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label
                htmlFor="tpl-editor-name"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Nome do Modelo *
              </label>
              <input
                id="tpl-editor-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Aviso de Entrega IRPF 2027"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="tpl-editor-category"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Categoria
              </label>
              <select
                id="tpl-editor-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as EmailTemplateCategory)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                {EMAIL_TEMPLATE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {EMAIL_TEMPLATE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 flex items-end pb-1">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-emerald-600 dark:[color-scheme:dark] cursor-pointer"
                />
                <span>Ativo</span>
              </label>
            </div>
          </div>

          <div>
            <label
              htmlFor="tpl-editor-subject"
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Assunto *
            </label>
            <input
              id="tpl-editor-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Ex.: Guia fiscal {{competencia}} disponível — {{cliente}}"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label
                htmlFor="tpl-editor-body"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300"
              >
                Mensagem do Modelo *
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {TEMPLATE_VARIABLES.map((v) => (
                  <button
                    key={v.token}
                    type="button"
                    onClick={() => handleInsertToken(v.token)}
                    title={`Inserir ${v.label} (ex.: ${v.example})`}
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500/50 text-[10px] font-mono text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {v.token}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="tpl-editor-body"
              rows={5}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Escreva o texto padrão usando {{cliente}}, {{regime}}, {{competencia}}..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {errorMsg}
            </p>
          )}

          {/* Live Preview with Sample Client */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Prévia personalizada</span>
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                Exemplo: {sampleClient ? sampleClient.trade_name || sampleClient.legal_name : 'Cliente Padrão'}
              </span>
            </div>
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              {previewSubject}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed max-h-28 overflow-y-auto">
              {previewBody}
            </p>
          </div>
        </form>
      </div>
    </div>
  );
};
