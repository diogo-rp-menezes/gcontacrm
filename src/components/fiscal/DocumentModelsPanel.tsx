import React, { useRef, useState } from 'react';
import {
  FileCode2,
  FileSearch,
  FolderOpen,
  Pencil,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Department,
  DocumentExtractTestResult,
  DocumentModel,
  DocumentModelKind,
  ObligationTemplate,
} from '../../types/crm';
import { api } from '../../lib/api';

interface DocumentModelsPanelProps {
  models: DocumentModel[];
  templates: ObligationTemplate[];
  departments: Department[];
  canDelete: boolean;
  onRefresh: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

const KIND_META: Record<DocumentModelKind, { label: string; badge: string }> = {
  tax_guide: {
    label: 'Guia de Imposto',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  payroll_doc: {
    label: 'Folha / DP',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  accounting_report: {
    label: 'Relatório Contábil',
    badge: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  },
  other: {
    label: 'Outro Documento',
    badge: 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
  },
};

export const DocumentModelsPanel: React.FC<DocumentModelsPanelProps> = ({
  models,
  templates,
  departments,
  canDelete,
  onRefresh,
  onNotify,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<DocumentModel | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [docKind, setDocKind] = useState<DocumentModelKind>('tax_guide');
  const [departmentId, setDepartmentId] = useState('');
  const [linkedTemplateId, setLinkedTemplateId] = useState('');
  const [vaultFolderName, setVaultFolderName] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [saving, setSaving] = useState(false);

  // Live extractor test state
  const [testingFile, setTestingFile] = useState(false);
  const [testResult, setTestResult] = useState<DocumentExtractTestResult | null>(null);
  const testInputRef = useRef<HTMLInputElement | null>(null);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setName('');
    setDocKind('tax_guide');
    setDepartmentId(departments[0]?.id || '');
    setLinkedTemplateId('');
    setVaultFolderName('');
    setKeywordsText('');
    setShowModal(true);
  };

  const openEdit = (m: DocumentModel) => {
    setEditing(m);
    setCode(m.code);
    setName(m.name);
    setDocKind(m.doc_kind);
    setDepartmentId(m.department_id || '');
    setLinkedTemplateId(m.linked_template_id || '');
    setVaultFolderName(m.vault_folder_name || '');
    setKeywordsText((m.identifier_keywords || []).join(', '));
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) {
      onNotify('error', 'Informe código e nome do modelo.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        doc_kind: docKind,
        department_id: departmentId || null,
        linked_template_id: linkedTemplateId || null,
        vault_folder_name: vaultFolderName.trim() || null,
        identifier_keywords: keywordsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editing) {
        await api.updateDocumentModel(editing.id, payload);
        onNotify('success', `Modelo ${payload.code} atualizado com sucesso.`);
      } else {
        await api.createDocumentModel(payload);
        onNotify('success', `Modelo ${payload.code} criado e pronto para leitura na Caixa de Entrada.`);
      }
      setShowModal(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao salvar modelo.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (m: DocumentModel) => {
    if (!window.confirm(`Excluir o modelo ${m.code} (${m.name})?`)) return;
    try {
      await api.deleteDocumentModel(m.id);
      onNotify('success', `Modelo ${m.code} excluído.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao excluir modelo.');
    }
  };

  const handleTestExtract = async (file: File) => {
    setTestingFile(true);
    try {
      const res = await api.testExtractDocumentModel(file);
      setTestResult(res);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Falha ao testar leitura do arquivo.');
    } finally {
      setTestingFile(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Live Test Extractor */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-amber-500" />
            Modelos de Documentos (Guias, Folha & Relatórios)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Ensine o sistema a reconhecer PDFs automaticamente por palavras-chave, CNPJ e competência para vincular à Agenda Fiscal e ao Cofre.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={testInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleTestExtract(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={testingFile}
            onClick={() => testInputRef.current?.click()}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSearch className="w-3.5 h-3.5 text-emerald-500" />
            <span>{testingFile ? 'Lendo arquivo...' : 'Testar Leitura em Arquivo'}</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Novo Modelo</span>
          </button>
        </div>
      </div>

      {/* Live Extraction Preview Card */}
      {testResult && (
        <div className="p-4 rounded-xl bg-emerald-500/5 border border-emerald-500/30 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
              <Sparkles className="w-4 h-4" />
              <span>Resultado da Leitura: {testResult.filename}</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono text-[10px]">
                Confiança {testResult.confidence_score}%
              </span>
            </div>
            <button
              type="button"
              onClick={() => setTestResult(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-500">CNPJ / CPF</div>
              <div className="font-mono font-bold text-slate-900 dark:text-white truncate">
                {testResult.extracted_cnpj || 'Não encontrado'}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-500">Cliente Casado</div>
              <div className="font-semibold text-slate-900 dark:text-white truncate">
                {testResult.matched_client_name || 'Não identificado'}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-500">Competência</div>
              <div className="font-mono font-bold text-slate-900 dark:text-white">
                {testResult.extracted_competence || '—'}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-500">Vencimento</div>
              <div className="font-mono font-bold text-slate-900 dark:text-white">
                {testResult.extracted_due_date || '—'}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-500">Valor Extraído</div>
              <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                {testResult.extracted_amount_cents !== null
                  ? (testResult.extracted_amount_cents / 100).toLocaleString('pt-BR', {
                      style: 'currency',
                      currency: 'BRL',
                    })
                  : '—'}
              </div>
            </div>
          </div>
          {testResult.signals.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {testResult.signals.map((sig, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-500/20 text-[11px] text-slate-700 dark:text-slate-300"
                >
                  ✓ {sig}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Models List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        {models.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nenhum modelo de documento cadastrado ainda.
          </div>
        ) : (
          models.map((m) => {
            const meta = KIND_META[m.doc_kind] || KIND_META.other;
            return (
              <div
                key={m.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                      {m.code}
                    </span>
                    <strong className="text-slate-900 dark:text-white">{m.name}</strong>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${meta.badge}`}>
                      {meta.label}
                    </span>
                    {m.linked_template_code && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10px] font-mono">
                        Baixa automática: {m.linked_template_code}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                    {m.vault_folder_name && (
                      <span className="inline-flex items-center gap-1">
                        <FolderOpen className="w-3 h-3 text-emerald-500" />
                        Cofre: <strong className="text-slate-700 dark:text-slate-300">{m.vault_folder_name}</strong>
                      </span>
                    )}
                    <span>•</span>
                    <span>
                      Palavras-chave:{' '}
                      <span className="font-mono text-[11px]">
                        {(m.identifier_keywords || []).join(', ') || '—'}
                      </span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(m)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Editar
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(m)}
                      className="p-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      title="Excluir modelo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Create/Edit Model Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setShowModal(false)}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0D1321] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-amber-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {editing ? `Editar Modelo • ${editing.code}` : 'Novo Modelo de Documento'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Código *</label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="Ex.: GFD, DARF"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono uppercase"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Nome do Modelo *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Guia FGTS Digital ou Folha de Ponto"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Tipo de Documento</label>
                  <select
                    value={docKind}
                    onChange={(e) => setDocKind(e.target.value as DocumentModelKind)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                  >
                    <option value="tax_guide">Guia de Imposto (Impostos & Guias)</option>
                    <option value="payroll_doc">Folha / DP (Documentos Entregues)</option>
                    <option value="accounting_report">Relatório Contábil (Documentos Entregues)</option>
                    <option value="other">Outro Documento</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Departamento</label>
                  <select
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                  >
                    <option value="">Geral</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Vincular a Regra da Agenda Fiscal (para baixa automática)
                </label>
                <select
                  value={linkedTemplateId}
                  onChange={(e) => setLinkedTemplateId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                >
                  <option value="">Sem vínculo fixo (publica como entrega avulsa se não casar)</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} — {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">Pasta de destino no Cofre do Cliente</label>
                <input
                  type="text"
                  value={vaultFolderName}
                  onChange={(e) => setVaultFolderName(e.target.value)}
                  placeholder="Ex.: DP / Guias FGTS ou DP / Holerites"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Palavras-chave identificadoras no PDF / nome do arquivo (separadas por vírgula)
                </label>
                <input
                  type="text"
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  placeholder="Ex.: FGTS DIGITAL, GFD, GUIA DO FGTS"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Salvando...' : 'Salvar Modelo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
