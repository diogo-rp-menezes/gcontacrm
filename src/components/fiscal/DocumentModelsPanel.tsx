import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  FileCode2,
  FileSearch,
  FileText,
  FolderOpen,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Department,
  DocumentExtractTestResult,
  DocumentFieldDataType,
  DocumentFieldMask,
  DocumentFieldRole,
  DocumentFieldRule,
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

const ROLE_OPTIONS: Array<{
  value: DocumentFieldRole;
  label: string;
  defaultType: DocumentFieldDataType;
  defaultMask: DocumentFieldMask;
  placeholder: string;
  badge: string;
}> = [
  {
    value: 'model_identifier',
    label: 'Identificador do Modelo',
    defaultType: 'text',
    defaultMask: 'text_contains',
    placeholder: 'Ex.: GFD - Guia do FGTS Digital',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  {
    value: 'cnpj_cpf',
    label: 'CNPJ / CPF da Empresa',
    defaultType: 'cnpj_cpf',
    defaultMask: 'CNPJ_14',
    placeholder: 'Âncora ex.: CPF/CNPJ do Empregador (opcional)',
    badge: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  },
  {
    value: 'competence',
    label: 'Competência',
    defaultType: 'date',
    defaultMask: 'MM/AAAA',
    placeholder: 'Âncora ex.: Período de Apuração ou Folha Mensal',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  {
    value: 'due_date',
    label: 'Data de Vencimento',
    defaultType: 'date',
    defaultMask: 'DD/MM/AAAA',
    placeholder: 'Âncora ex.: Pagar este documento até',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  },
  {
    value: 'amount',
    label: 'Valor do Documento',
    defaultType: 'currency',
    defaultMask: 'BRL_CURRENCY',
    placeholder: 'Âncora ex.: Valor a recolher ou Valor Total',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  {
    value: 'other',
    label: 'Outro Identificador',
    defaultType: 'text',
    defaultMask: 'text_contains',
    placeholder: 'Texto ou rótulo auxiliar',
    badge: 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
  },
];

const MASK_OPTIONS_BY_TYPE: Record<
  DocumentFieldDataType,
  Array<{ value: DocumentFieldMask; label: string }>
> = {
  text: [{ value: 'text_contains', label: 'Contém texto exato' }],
  date: [
    { value: 'MM/AAAA', label: 'MM/AAAA (ex.: 03/2024)' },
    { value: 'MMMM/AAAA', label: 'MMMM/AAAA (ex.: Março/2024)' },
    { value: 'MMMM de AAAA', label: 'MMMM de AAAA (ex.: Outubro de 2026)' },
    { value: 'DD/MM/AAAA', label: 'DD/MM/AAAA (ex.: 19/04/2024)' },
    { value: 'AAAA-MM', label: 'AAAA-MM (ex.: 2026-10)' },
    { value: 'MMAAAA', label: 'MMAAAA (ex.: 112026)' },
  ],
  cnpj_cpf: [
    { value: 'CNPJ_14', label: 'CNPJ Completo (XX.XXX.XXX/XXXX-XX)' },
    { value: 'CNPJ_ROOT_8', label: 'CNPJ Raiz 8 dígitos (XX.XXX.XXX — FGTS Digital)' },
    { value: 'CPF_11', label: 'CPF (XXX.XXX.XXX-XX)' },
  ],
  currency: [{ value: 'BRL_CURRENCY', label: 'Moeda BR (1.234,56 com ou sem R$)' }],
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
  const [fieldRules, setFieldRules] = useState<DocumentFieldRule[]>([]);
  const [saving, setSaving] = useState(false);

  // New rule builder row state
  const [newRuleRole, setNewRuleRole] = useState<DocumentFieldRole>('model_identifier');
  const [newRuleType, setNewRuleType] = useState<DocumentFieldDataType>('text');
  const [newRuleMask, setNewRuleMask] = useState<DocumentFieldMask>('text_contains');
  const [newRuleAnchor, setNewRuleAnchor] = useState('');

  // In-modal sample file viewer & live extraction state
  const [sampleFile, setSampleFile] = useState<File | null>(null);
  const [sampleFilename, setSampleFilename] = useState<string | null>(null);
  const [sampleMimeType, setSampleMimeType] = useState<string | null>(null);
  const [samplePreviewUrl, setSamplePreviewUrl] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'pdf' | 'text'>('pdf');
  const [testingSample, setTestingSample] = useState(false);
  const [sampleResult, setSampleResult] = useState<DocumentExtractTestResult | null>(null);
  const sampleInputRef = useRef<HTMLInputElement | null>(null);

  // Clean up object URL when modal closes or file changes
  useEffect(() => {
    return () => {
      if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    };
  }, [samplePreviewUrl]);

  const resetSamplePreview = () => {
    if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    setSampleFile(null);
    setSampleFilename(null);
    setSampleMimeType(null);
    setSamplePreviewUrl(null);
    setSampleResult(null);
    setPreviewTab('pdf');
  };

  const openCreate = () => {
    resetSamplePreview();
    setEditing(null);
    setCode('');
    setName('');
    setDocKind('tax_guide');
    setDepartmentId(departments[0]?.id || '');
    setLinkedTemplateId('');
    setVaultFolderName('');
    setFieldRules([]);
    setNewRuleRole('model_identifier');
    setNewRuleType('text');
    setNewRuleMask('text_contains');
    setNewRuleAnchor('');
    setShowModal(true);
  };

  const openEdit = (m: DocumentModel) => {
    resetSamplePreview();
    setEditing(m);
    setCode(m.code);
    setName(m.name);
    setDocKind(m.doc_kind);
    setDepartmentId(m.department_id || '');
    setLinkedTemplateId(m.linked_template_id || '');
    setVaultFolderName(m.vault_folder_name || '');
    const initialRules: DocumentFieldRule[] =
      m.field_rules && m.field_rules.length > 0
        ? m.field_rules
        : (m.identifier_keywords || []).map((kw, idx) => ({
            id: `kw-${idx}`,
            role: 'model_identifier',
            data_type: 'text',
            anchor: kw,
            mask: 'text_contains',
          }));
    setFieldRules(initialRules);
    setNewRuleRole('model_identifier');
    setNewRuleType('text');
    setNewRuleMask('text_contains');
    setNewRuleAnchor('');
    setShowModal(true);

    // Automatically reload persisted sample PDF if this model has one
    if (m.sample_filename) {
      setSampleFilename(m.sample_filename);
      setSampleMimeType(m.sample_mime_type || 'application/pdf');
      void api
        .fetchDocumentModelSampleBlob(m.id)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          setSamplePreviewUrl(url);
          setPreviewTab(
            (m.sample_mime_type || '').includes('pdf') ||
              m.sample_filename!.toLowerCase().endsWith('.pdf')
              ? 'pdf'
              : 'text',
          );
          return runLiveExtract(null, initialRules, m.id, m);
        })
        .catch(() => {
          // Ignore if sample file was removed from disk
        });
    }
  };

  const handleRoleChange = (nextRole: DocumentFieldRole) => {
    setNewRuleRole(nextRole);
    const meta = ROLE_OPTIONS.find((r) => r.value === nextRole);
    if (meta) {
      setNewRuleType(meta.defaultType);
      setNewRuleMask(meta.defaultMask);
    }
  };

  const handleTypeChange = (nextType: DocumentFieldDataType) => {
    setNewRuleType(nextType);
    const firstMask = MASK_OPTIONS_BY_TYPE[nextType]?.[0]?.value;
    if (firstMask) setNewRuleMask(firstMask);
  };

  const handleAddRule = () => {
    const cleanAnchor = newRuleAnchor.trim();
    if (newRuleRole === 'model_identifier' && !cleanAnchor) {
      onNotify('error', 'Informe o texto identificador do modelo (ex.: GFD - Guia do FGTS Digital).');
      return;
    }
    const nextRule: DocumentFieldRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: newRuleRole,
      data_type: newRuleType,
      anchor: cleanAnchor,
      mask: newRuleMask,
    };
    const nextRules = [...fieldRules, nextRule];
    setFieldRules(nextRules);
    setNewRuleAnchor('');
    if (sampleFile || (editing && sampleFilename)) {
      void runLiveExtract(sampleFile, nextRules, editing?.id);
    }
  };

  const handleRemoveRule = (ruleId: string) => {
    const nextRules = fieldRules.filter((r) => r.id !== ruleId);
    setFieldRules(nextRules);
    if (sampleFile || (editing && sampleFilename)) {
      void runLiveExtract(sampleFile, nextRules, editing?.id);
    }
  };

  const runLiveExtract = async (
    file: File | null,
    rulesOverride?: DocumentFieldRule[],
    modelIdOverride?: string,
    modelSnapshot?: DocumentModel,
  ) => {
    setTestingSample(true);
    try {
      const rulesToTest = rulesOverride ?? fieldRules;
      const keywordsFromRules = rulesToTest
        .filter((r) => r.role === 'model_identifier' && r.anchor.trim())
        .map((r) => r.anchor.trim());
      const draftModel = {
        id: modelSnapshot?.id || editing?.id || 'draft-model',
        code: (modelSnapshot?.code || code || 'MODELO').trim().toUpperCase(),
        name: (modelSnapshot?.name || name || 'Modelo em Edição').trim(),
        doc_kind: modelSnapshot?.doc_kind || docKind,
        department_id: modelSnapshot?.department_id ?? (departmentId || null),
        linked_template_id: modelSnapshot?.linked_template_id ?? (linkedTemplateId || null),
        vault_folder_name: modelSnapshot?.vault_folder_name ?? (vaultFolderName.trim() || null),
        identifier_keywords: keywordsFromRules,
        field_rules: rulesToTest,
      };
      const res = await api.testExtractDocumentModel(file, draftModel, modelIdOverride || editing?.id);
      setSampleResult(res);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao analisar arquivo de exemplo.');
    } finally {
      setTestingSample(false);
    }
  };

  const handleSampleFileUpload = (file: File) => {
    if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    setSampleFile(file);
    setSampleFilename(file.name);
    setSampleMimeType(file.type || 'application/pdf');
    const url = URL.createObjectURL(file);
    setSamplePreviewUrl(url);
    setPreviewTab(file.type.includes('pdf') || file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'text');
    void runLiveExtract(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) {
      onNotify('error', 'Informe código e nome do modelo.');
      return;
    }
    setSaving(true);
    try {
      const identifierKeywords = fieldRules
        .filter((r) => r.role === 'model_identifier' && r.anchor.trim())
        .map((r) => r.anchor.trim());

      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        doc_kind: docKind,
        department_id: departmentId || null,
        linked_template_id: linkedTemplateId || null,
        vault_folder_name: vaultFolderName.trim() || null,
        identifier_keywords: identifierKeywords.length > 0 ? identifierKeywords : [code.trim().toUpperCase()],
        field_rules: fieldRules,
      };
      let savedModel: DocumentModel;
      if (editing) {
        savedModel = await api.updateDocumentModel(editing.id, payload);
      } else {
        savedModel = await api.createDocumentModel(payload);
      }
      if (sampleFile) {
        await api.uploadDocumentModelSample(savedModel.id, sampleFile);
      }
      onNotify(
        'success',
        editing
          ? `Modelo ${payload.code} salvo com ${fieldRules.length} identificador(es)${sampleFile ? ' e PDF de exemplo' : ''}.`
          : `Modelo ${payload.code} criado com sucesso.`,
      );
      setShowModal(false);
      resetSamplePreview();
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

  const activeRoleMeta = ROLE_OPTIONS.find((r) => r.value === newRuleRole) || ROLE_OPTIONS[0];
  const activeMaskOptions = MASK_OPTIONS_BY_TYPE[newRuleType] || [];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-amber-500" />
            Modelos de Documentos (Guias, Folha & Relatórios)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Abra qualquer modelo para subir um PDF real de exemplo, visualizar o documento lado a lado e configurar cada identificador, tipo e máscara.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Novo Modelo</span>
        </button>
      </div>

      {/* Models List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        {models.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nenhum modelo de documento cadastrado ainda.
          </div>
        ) : (
          models.map((m) => {
            const meta = KIND_META[m.doc_kind] || KIND_META.other;
            const rulesCount = m.field_rules?.length || m.identifier_keywords?.length || 0;
            return (
              <div
                key={m.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1.5 min-w-0">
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
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                      {rulesCount} identificador(es)
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                    {m.vault_folder_name && (
                      <span className="inline-flex items-center gap-1">
                        <FolderOpen className="w-3 h-3 text-emerald-500" />
                        Cofre: <strong className="text-slate-700 dark:text-slate-300">{m.vault_folder_name}</strong>
                      </span>
                    )}
                    {(m.field_rules || []).slice(0, 3).map((r) => (
                      <span
                        key={r.id}
                        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 text-[10px] font-mono"
                      >
                        {r.anchor || r.role}
                        {r.mask && r.mask !== 'text_contains' ? ` [${r.mask}]` : ''}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(m)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Editar & Testar PDF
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

      {/* 2-Column Enterprise Model Editor Modal with Live PDF Viewer + Item-by-Item Rules */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowModal(false);
              resetSamplePreview();
            }
          }}
        >
          <div className="w-full max-w-6xl max-h-[94vh] flex flex-col rounded-2xl bg-white dark:bg-[#0D1321] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5">
                <Receipt className="w-4 h-4 text-amber-500" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {editing ? `Editar Modelo • ${editing.code}` : 'Novo Modelo de Documento'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Suba um PDF real à esquerda para inspecionar e valide cada identificador item a item à direita.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowModal(false);
                  resetSamplePreview();
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body: 2 Columns */}
            <form
              onSubmit={handleSave}
              className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
            >
              {/* LEFT COLUMN: Sample PDF Upload, Viewer & Live Extraction */}
              <div className="lg:col-span-6 p-4 flex flex-col gap-3 bg-slate-50/70 dark:bg-slate-950/40 min-h-[420px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                    <Eye className="w-4 h-4 text-emerald-500" />
                    <span>Arquivo de Exemplo & Leitura ao Vivo</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={sampleInputRef}
                      type="file"
                      accept=".pdf,.txt,.csv,.xml,.png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleSampleFileUpload(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => sampleInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-amber-400" />
                      <span>{sampleFilename ? 'Trocar Arquivo' : 'Carregar PDF de Exemplo'}</span>
                    </button>
                    {sampleFilename && (
                      <button
                        type="button"
                        disabled={testingSample}
                        onClick={() => void runLiveExtract(sampleFile, undefined, editing?.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${testingSample ? 'animate-spin' : ''}`} />
                        <span>Re-testar</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Preview Tabs (PDF visual vs Extracted raw text) */}
                {sampleFilename ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-slate-600 dark:text-slate-300 truncate">
                        {sampleFilename}
                      </span>
                      <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-800 p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewTab('pdf')}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            previewTab === 'pdf'
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-500'
                          }`}
                        >
                          Visualizar Arquivo
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewTab('text')}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            previewTab === 'text'
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-500'
                          }`}
                        >
                          Texto Extraído
                        </button>
                      </div>
                    </div>

                    {previewTab === 'pdf' && samplePreviewUrl ? (
                      <div className="flex-1 min-h-[280px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                        {(sampleMimeType || '').startsWith('image/') ? (
                          <img
                            src={samplePreviewUrl}
                            alt={sampleFilename}
                            className="w-full h-full object-contain max-h-[360px]"
                          />
                        ) : (
                          <iframe
                            src={samplePreviewUrl}
                            title="Pré-visualização do modelo"
                            className="w-full h-[340px] border-0"
                          />
                        )}
                      </div>
                    ) : (
                      <pre className="flex-1 min-h-[220px] max-h-[340px] overflow-auto p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap select-text">
                        {sampleResult?.extracted_text_preview ||
                          (testingSample
                            ? 'Extraindo texto do documento...'
                            : 'Nenhum texto extraído deste arquivo (PDF baseado em imagem ou vazio).')}
                      </pre>
                    )}

                    {/* Live Extraction Summary */}
                    {sampleResult && (
                      <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/30 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5" />
                            Leitura com suas regras atuais
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono text-[10px] font-bold">
                            Confiança {sampleResult.confidence_score}%
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                          <div className="p-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                            <div className="text-[10px] text-slate-500">CNPJ / Raiz / CPF</div>
                            <div className="font-mono font-bold truncate">
                              {sampleResult.extracted_cnpj || '—'}
                            </div>
                          </div>
                          <div className="p-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                            <div className="text-[10px] text-slate-500">Competência</div>
                            <div className="font-mono font-bold">
                              {sampleResult.extracted_competence || '—'}
                            </div>
                          </div>
                          <div className="p-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                            <div className="text-[10px] text-slate-500">Vencimento</div>
                            <div className="font-mono font-bold">
                              {sampleResult.extracted_due_date || '—'}
                            </div>
                          </div>
                          <div className="p-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                            <div className="text-[10px] text-slate-500">Valor</div>
                            <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                              {sampleResult.extracted_amount_cents !== null
                                ? (sampleResult.extracted_amount_cents / 100).toLocaleString('pt-BR', {
                                    style: 'currency',
                                    currency: 'BRL',
                                  })
                                : '—'}
                            </div>
                          </div>
                        </div>
                        {sampleResult.matched_client_name && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
                            ✓ Cliente identificado: {sampleResult.matched_client_name}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div
                    onClick={() => sampleInputRef.current?.click()}
                    className="flex-1 min-h-[300px] rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-amber-500/60 bg-white/60 dark:bg-slate-900/40 flex flex-col items-center justify-center p-6 text-center gap-2 cursor-pointer transition-colors"
                  >
                    <FileSearch className="w-8 h-8 text-amber-500/80" />
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Clique para carregar um PDF real (DARF, GFD, DAS, Folha, Holerite...)
                    </div>
                    <p className="text-[11px] text-slate-500 max-w-xs">
                      O documento será exibido aqui ao lado para você consultar os campos e testar cada identificador em tempo real.
                    </p>
                  </div>
                )}
              </div>

              {/* RIGHT COLUMN: Model Metadata + Item-by-Item Field Rules Builder */}
              <div className="lg:col-span-6 p-4 space-y-3.5 text-xs flex flex-col justify-between">
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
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
                        placeholder="Ex.: Guia FGTS Digital ou Holerites Mensais"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Tipo de Documento</label>
                      <select
                        value={docKind}
                        onChange={(e) => setDocKind(e.target.value as DocumentModelKind)}
                        className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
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
                        className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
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

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Regra da Agenda (baixa auto)</label>
                      <select
                        value={linkedTemplateId}
                        onChange={(e) => setLinkedTemplateId(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                      >
                        <option value="">Sem vínculo fixo</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.code} — {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Pasta no Cofre do Cliente</label>
                      <input
                        type="text"
                        value={vaultFolderName}
                        onChange={(e) => setVaultFolderName(e.target.value)}
                        placeholder="Ex.: DP / Guias FGTS"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                      />
                    </div>
                  </div>

                  {/* Item-by-Item Identifier & Field Rule Builder */}
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-amber-500" />
                        Identificadores & Campos Extraídos ({fieldRules.length})
                      </span>
                    </div>

                    {/* Existing rules list */}
                    {fieldRules.length > 0 ? (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {fieldRules.map((rule) => {
                          const roleMeta = ROLE_OPTIONS.find((r) => r.value === rule.role);
                          return (
                            <div
                              key={rule.id}
                              className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    roleMeta?.badge || 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {roleMeta?.label || rule.role}
                                </span>
                                {rule.anchor && (
                                  <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate max-w-[190px]">
                                    "{rule.anchor}"
                                  </span>
                                )}
                                {rule.mask && rule.mask !== 'text_contains' && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                                    {rule.mask}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoveRule(rule.id)}
                                className="text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                                title="Remover identificador"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500">
                        Adicione abaixo os identificadores de texto, CNPJ/Raiz, Competência, Vencimento ou Valor.
                      </p>
                    )}

                    {/* Add new rule controls */}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Finalidade
                          </label>
                          <select
                            value={newRuleRole}
                            onChange={(e) => handleRoleChange(e.target.value as DocumentFieldRole)}
                            className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
                          >
                            {ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Tipo de Dado
                          </label>
                          <select
                            value={newRuleType}
                            onChange={(e) => handleTypeChange(e.target.value as DocumentFieldDataType)}
                            className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
                          >
                            <option value="text">Texto</option>
                            <option value="date">Data / Competência</option>
                            <option value="cnpj_cpf">CNPJ / CPF</option>
                            <option value="currency">Valor (R$)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Máscara / Formato
                          </label>
                          <select
                            value={newRuleMask}
                            onChange={(e) => setNewRuleMask(e.target.value as DocumentFieldMask)}
                            className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
                          >
                            {activeMaskOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newRuleAnchor}
                          onChange={(e) => setNewRuleAnchor(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddRule();
                            }
                          }}
                          placeholder={activeRoleMeta.placeholder}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleAddRule}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Adicionar
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setShowModal(false);
                      resetSamplePreview();
                    }}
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
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
