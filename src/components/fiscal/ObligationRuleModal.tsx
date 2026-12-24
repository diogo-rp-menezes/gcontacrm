import React, { useEffect, useRef, useState } from 'react';
import {
  FileCode2,
  FileText,
  FolderOpen,
  Lock,
  Paperclip,
  Pin,
  Receipt,
  Repeat,
  X,
} from 'lucide-react';
import type {
  Client,
  Department,
  DocumentModel,
  ObligationDeliveryMode,
  ObligationFrequency,
  ObligationScope,
  ObligationTargetScope,
  ObligationTemplate,
  TaxRegime,
} from '../../types/crm';
import { api } from '../../lib/api';
import { ScalableClientPicker } from './ScalableClientPicker';

interface ObligationRuleModalProps {
  clients: Client[];
  departments: Department[];
  editingTemplate?: ObligationTemplate | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const REGIME_LIST: TaxRegime[] = ['MEI', 'SIMPLES', 'PRESUMIDO', 'REAL'];
const MONTH_LABELS = [
  { num: 1, label: 'Jan' },
  { num: 2, label: 'Fev' },
  { num: 3, label: 'Mar' },
  { num: 4, label: 'Abr' },
  { num: 5, label: 'Mai' },
  { num: 6, label: 'Jun' },
  { num: 7, label: 'Jul' },
  { num: 8, label: 'Ago' },
  { num: 9, label: 'Set' },
  { num: 10, label: 'Out' },
  { num: 11, label: 'Nov' },
  { num: 12, label: 'Dez' },
];

export const ObligationRuleModal: React.FC<ObligationRuleModalProps> = ({
  clients,
  departments,
  editingTemplate,
  onClose,
  onSaved,
}) => {
  const isEditing = Boolean(editingTemplate);
  const [mode, setMode] = useState<'recurring' | 'single'>('recurring');

  const [code, setCode] = useState(editingTemplate?.code || '');
  const [name, setName] = useState(editingTemplate?.name || '');
  const [departmentId, setDepartmentId] = useState(
    editingTemplate?.department_id || departments[0]?.id || '',
  );
  const [scope, setScope] = useState<ObligationScope>(editingTemplate?.scope || 'FEDERAL');
  const [deliveryMode, setDeliveryMode] = useState<ObligationDeliveryMode>(
    editingTemplate?.delivery_mode || 'internal',
  );

  // Recurring settings
  const [frequency, setFrequency] = useState<ObligationFrequency>(() => {
    const f = editingTemplate?.frequency;
    return f === 'quarterly' || f === 'yearly' ? f : 'monthly';
  });
  const [months, setMonths] = useState<number[]>(
    editingTemplate?.due_rule?.months && editingTemplate.due_rule.months.length > 0
      ? editingTemplate.due_rule.months
      : [1, 4, 7, 10],
  );
  const [yearlyMonth, setYearlyMonth] = useState<number>(
    editingTemplate?.frequency === 'yearly' && editingTemplate.due_rule?.months?.[0]
      ? editingTemplate.due_rule.months[0]
      : 3,
  );
  const [day, setDay] = useState<number>(editingTemplate?.day || 20);
  const [adjust, setAdjust] = useState<'previous' | 'next' | 'none'>(
    editingTemplate?.business_day_adjust || 'previous',
  );
  const [competenceOffset, setCompetenceOffset] = useState<number>(
    editingTemplate?.competence_offset ?? -1,
  );
  const [targetScope, setTargetScope] = useState<ObligationTargetScope>(
    editingTemplate?.target_scope || 'by_regime',
  );
  const [regimes, setRegimes] = useState<TaxRegime[]>(
    editingTemplate?.regimes?.length ? editingTemplate.regimes : ['SIMPLES'],
  );
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>(
    editingTemplate?.target_client_ids || [],
  );
  const [vaultFolderName, setVaultFolderName] = useState(
    editingTemplate?.vault_folder_name || '',
  );
  const [docModels, setDocModels] = useState<DocumentModel[]>([]);
  const [linkedModelId, setLinkedModelId] = useState<string>('');
  const [initialLinkedModelId, setInitialLinkedModelId] = useState<string>('');

  useEffect(() => {
    let active = true;
    void api
      .listDocumentModels()
      .then((list) => {
        if (!active) return;
        setDocModels(list);
        if (editingTemplate) {
          const current = list.find((m) => m.linked_template_id === editingTemplate.id);
          if (current) {
            setLinkedModelId(current.id);
            setInitialLinkedModelId(current.id);
          }
        }
      })
      .catch(() => {
        // Ignore if unavailable
      });
    return () => {
      active = false;
    };
  }, [editingTemplate]);
  const [autoTaskDays, setAutoTaskDays] = useState<number>(
    editingTemplate?.auto_task_days_before ?? 7,
  );
  const [reminderDays, setReminderDays] = useState<number>(() => {
    const r = editingTemplate?.reminder_days_before;
    if (Array.isArray(r)) return r[0] ?? 5;
    return typeof r === 'number' ? r : 5;
  });
  const [clientReminderDays, setClientReminderDays] = useState<number>(
    editingTemplate?.client_reminder_days_before ?? 3,
  );

  // Single task settings
  const todayIso = new Date().toISOString().slice(0, 10);
  const [singleDueDate, setSingleDueDate] = useState(todayIso);
  const [singleCompetence, setSingleCompetence] = useState(todayIso.slice(0, 7));
  const [singleAmountBrl, setSingleAmountBrl] = useState('');
  const [singleNote, setSingleNote] = useState('');
  const [singleFile, setSingleFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleRegime = (r: TaxRegime) => {
    setRegimes((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  };

  const toggleQuarterMonth = (m: number) => {
    setMonths((prev) =>
      prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m].sort((a, b) => a - b),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Informe o nome da rotina ou obrigação.');
      return;
    }

    setSaving(true);
    try {
      if (mode === 'single' && !isEditing) {
        if (selectedClientIds.length === 0) {
          setError('Selecione ao menos um cliente para a tarefa única.');
          setSaving(false);
          return;
        }
        const fd = new FormData();
        fd.append('name', name.trim());
        if (code.trim()) fd.append('code', code.trim().toUpperCase());
        if (departmentId) fd.append('department_id', departmentId);
        fd.append('scope', scope);
        fd.append('delivery_mode', deliveryMode);
        fd.append('due_date', singleDueDate);
        fd.append('competence', singleCompetence);
        fd.append('client_ids', JSON.stringify(selectedClientIds));
        if (vaultFolderName.trim()) fd.append('vault_folder_name', vaultFolderName.trim());
        if (singleNote.trim()) fd.append('completion_note', singleNote.trim());
        if (deliveryMode === 'client_tax' && singleAmountBrl.trim()) {
          const parsed = Number(singleAmountBrl.replace(/\./g, '').replace(',', '.'));
          if (Number.isFinite(parsed) && parsed >= 0) {
            fd.append('tax_amount_cents', String(Math.round(parsed * 100)));
          }
        }
        if (singleFile) {
          fd.append('file', singleFile);
        }
        const res = await api.createSingleObligation(fd);
        onSaved(
          `Tarefa única criada para ${res.created_count} cliente(s)${singleFile ? ' com arquivo anexado!' : '.'}`,
        );
        return;
      }

      if (!code.trim()) {
        setError('Informe o código curto da regra (ex.: DAS, GFD, ESOCIAL).');
        setSaving(false);
        return;
      }
      if (targetScope === 'by_regime' && regimes.length === 0) {
        setError('Selecione ao menos um regime tributário.');
        setSaving(false);
        return;
      }
      if (targetScope === 'selected_clients' && selectedClientIds.length === 0) {
        setError('Selecione ao menos um cliente na lista.');
        setSaving(false);
        return;
      }

      const dueMonths =
        frequency === 'quarterly'
          ? months.length > 0
            ? months
            : [1, 4, 7, 10]
          : frequency === 'yearly'
            ? [yearlyMonth]
            : undefined;

      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        scope,
        jurisdiction: scope === 'MUNICIPAL' ? 'Municipal' : scope === 'ESTADUAL' ? 'Estadual' : 'Nacional',
        department_id: departmentId || null,
        delivery_mode: deliveryMode,
        competence_offset: competenceOffset,
        target_scope: targetScope,
        regimes: targetScope === 'by_regime' ? regimes : [],
        target_client_ids: targetScope === 'selected_clients' ? selectedClientIds : [],
        vault_folder_name: vaultFolderName.trim() || null,
        due_rule: {
          day,
          frequency,
          business_day_adjust: adjust,
          ...(dueMonths ? { months: dueMonths } : {}),
        },
        auto_task_days_before: autoTaskDays,
        reminder_days_before: reminderDays,
        client_reminder_days_before: clientReminderDays,
      };

      let savedTemplate: ObligationTemplate;
      if (editingTemplate) {
        savedTemplate = await api.updateObligationTemplate(editingTemplate.id, payload);
      } else {
        savedTemplate = await api.createObligationTemplate(payload);
      }

      // Sync bidirectional link with Document Model (Smart Inbox auto-matching)
      if (initialLinkedModelId && initialLinkedModelId !== linkedModelId) {
        await api
          .updateDocumentModel(initialLinkedModelId, { linked_template_id: null })
          .catch(() => {});
      }
      if (linkedModelId && deliveryMode !== 'internal') {
        await api
          .updateDocumentModel(linkedModelId, { linked_template_id: savedTemplate.id })
          .catch(() => {});
      }

      onSaved(
        editingTemplate
          ? `Regra ${payload.code} atualizada com sucesso.`
          : `Regra recorrente ${payload.code} criada e sincronizada na competência.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#0D1321] border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 bg-white/95 dark:bg-[#0D1321]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {isEditing ? `Editar Regra • ${editingTemplate?.code}` : 'Configurar Rotina na Agenda do Escritório'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Defina recorrência, separação Interno × Cliente e escopo de empresas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Mode Toggle: Recurring vs Single */}
          {!isEditing && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMode('recurring')}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  mode === 'recurring'
                    ? 'bg-amber-600 text-white shadow'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                Regra Recorrente (Por Competência)
              </button>
              <button
                type="button"
                onClick={() => setMode('single')}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  mode === 'single'
                    ? 'bg-amber-600 text-white shadow'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
                Tarefa Única / Avulsa (Data Fixa)
              </button>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-medium">
              {error}
            </div>
          )}

          {/* Identification */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Código {mode === 'recurring' ? '*' : '(opcional)'}
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder={mode === 'recurring' ? 'Ex.: GFD, DAS' : 'Ex.: AVULSA'}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono uppercase text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Nome da Rotina / Obrigação *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  mode === 'recurring'
                    ? 'Ex.: Enviar Guia GFD — FGTS Digital'
                    : 'Ex.: Conferir Alteração Contratual ou Enviar Guia Retificada'
                }
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Department & Scope */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Departamento Responsável
              </label>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              >
                <option value="">Geral / Sem departamento fixo</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Esfera / Natureza
              </label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as ObligationScope)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              >
                <option value="FEDERAL">FEDERAL</option>
                <option value="ESTADUAL">ESTADUAL</option>
                <option value="MUNICIPAL">MUNICIPAL</option>
                <option value="TRABALHISTA">TRABALHISTA / DP</option>
                <option value="SOCIETARIO">SOCIETÁRIO / CONTÁBIL</option>
              </select>
            </div>
          </div>

          {/* 3-Way Delivery Mode / Visibility */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Destino & Visibilidade (Separação Escritório × Cliente) *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                {
                  id: 'internal' as const,
                  title: '100% Interno',
                  desc: 'Invisível ao cliente (eSocial, DCTF, PGDAS, Fechar Folha)',
                  icon: <Lock className="w-4 h-4 text-amber-500" />,
                },
                {
                  id: 'client_tax' as const,
                  title: 'Guia de Imposto',
                  desc: 'Publica no Portal em Vencimentos + Valor + Marcar Pago',
                  icon: <Receipt className="w-4 h-4 text-emerald-500" />,
                },
                {
                  id: 'client_doc' as const,
                  title: 'Doc / Relatório',
                  desc: 'Publica no Portal em Documentos Entregues (Holerite, Ponto)',
                  icon: <FileText className="w-4 h-4 text-sky-500" />,
                },
              ].map((opt) => {
                const active = deliveryMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDeliveryMode(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs text-slate-900 dark:text-white">
                      {opt.icon}
                      <span>{opt.title}</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {mode === 'recurring' ? (
            <>
              {/* Recurrence & Competence Offset */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Recorrência
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as ObligationFrequency)}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="monthly">Mensal (todo mês)</option>
                    <option value="quarterly">Trimestral</option>
                    <option value="yearly">Anual</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Dia de Vencimento (1–28)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={day}
                    onChange={(e) => setDay(Math.min(28, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Feriado / Fim de semana
                  </label>
                  <select
                    value={adjust}
                    onChange={(e) => setAdjust(e.target.value as 'previous' | 'next' | 'none')}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="previous">Antecipar (dia útil anterior)</option>
                    <option value="next">Postergar (próximo dia útil)</option>
                    <option value="none">Manter data fixa</option>
                  </select>
                </div>

                {frequency === 'quarterly' && (
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Meses de vencimento no ano
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {MONTH_LABELS.map((m) => (
                        <button
                          key={m.num}
                          type="button"
                          onClick={() => toggleQuarterMonth(m.num)}
                          className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                            months.includes(m.num)
                              ? 'bg-amber-600 text-white'
                              : 'bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {frequency === 'yearly' && (
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Mês de vencimento anual
                    </label>
                    <select
                      value={yearlyMonth}
                      onChange={(e) => setYearlyMonth(Number(e.target.value))}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                    >
                      {MONTH_LABELS.map((m) => (
                        <option key={m.num} value={m.num}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Competência de Referência (Offset)
                  </label>
                  <select
                    value={competenceOffset}
                    onChange={(e) => setCompetenceOffset(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value={-1}>Mês anterior ao vencimento (-1) — Padrão DAS, FGTS, eSocial</option>
                    <option value={0}>Mesmo mês do vencimento (0)</option>
                    <option value={-12}>Ano anterior (-12) — Padrão DEFIS, ECD, ECF</option>
                  </select>
                </div>
              </div>

              {/* Target Scope: By Regime vs Selected Clients */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Escopo de Aplicação
                  </label>
                  <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 p-0.5 border border-slate-200 dark:border-slate-800 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTargetScope('by_regime')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        targetScope === 'by_regime'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500'
                      }`}
                    >
                      Por Regime Tributário
                    </button>
                    <button
                      type="button"
                      onClick={() => setTargetScope('selected_clients')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        targetScope === 'selected_clients'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500'
                      }`}
                    >
                      Clientes Selecionados
                    </button>
                  </div>
                </div>

                {targetScope === 'by_regime' ? (
                  <div className="flex flex-wrap gap-2">
                    {REGIME_LIST.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => toggleRegime(r)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                          regimes.includes(r)
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                ) : (
                  <ScalableClientPicker
                    clients={clients}
                    selectedIds={selectedClientIds}
                    onChange={setSelectedClientIds}
                  />
                )}
              </div>

              {/* Linked Document Model (Smart Inbox Auto-Match) + Vault Folder & 2-Stage Automation */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {deliveryMode !== 'internal' && (
                  <div className="sm:col-span-3">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 mb-1">
                      <FileCode2 className="w-3.5 h-3.5" />
                      <span>Modelo de Documento Vinculado (Baixa Automática na Caixa de Entrada)</span>
                    </label>
                    <select
                      value={linkedModelId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setLinkedModelId(nextId);
                        const chosen = docModels.find((m) => m.id === nextId);
                        if (chosen?.vault_folder_name && !vaultFolderName.trim()) {
                          setVaultFolderName(chosen.vault_folder_name);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-amber-500/5 dark:bg-slate-950 border border-amber-500/40 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                    >
                      <option value="">Nenhum (baixa e anexo manual pela equipe)</option>
                      {docModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.code} — {m.name}
                          {m.linked_template_code && m.linked_template_id !== editingTemplate?.id
                            ? ` (atualmente em ${m.linked_template_code})`
                            : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pasta padrão no Cofre do Cliente (opcional)
                  </label>
                  <input
                    type="text"
                    value={vaultFolderName}
                    onChange={(e) => setVaultFolderName(e.target.value)}
                    placeholder={
                      deliveryMode === 'client_tax'
                        ? 'Ex.: Fiscal / Guias DAS'
                        : deliveryMode === 'client_doc'
                          ? 'Ex.: DP / Holerites'
                          : 'Ex.: Interno / Recibos eSocial'
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Tarefa equipe (dias antes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={autoTaskDays}
                    onChange={(e) => setAutoTaskDays(Math.max(1, Number(e.target.value) || 7))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Alerta interno (dias antes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={reminderDays}
                    onChange={(e) => setReminderDays(Math.max(1, Number(e.target.value) || 5))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                {deliveryMode === 'client_tax' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mb-1">
                      Lembrete cliente pós-envio
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={clientReminderDays}
                      onChange={(e) => setClientReminderDays(Math.max(1, Number(e.target.value) || 3))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-emerald-500/40 text-xs font-mono"
                    />
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Single Task Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Data Fixa de Prazo *
                  </label>
                  <input
                    type="date"
                    value={singleDueDate}
                    onChange={(e) => setSingleDueDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Competência (AAAA-MM)
                  </label>
                  <input
                    type="month"
                    value={singleCompetence}
                    onChange={(e) => setSingleCompetence(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                {deliveryMode === 'client_tax' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Valor da Guia (R$)
                    </label>
                    <input
                      type="text"
                      value={singleAmountBrl}
                      onChange={(e) => setSingleAmountBrl(e.target.value)}
                      placeholder="Ex.: 1.480,50"
                      className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                )}
              </div>

              <ScalableClientPicker
                clients={clients}
                selectedIds={selectedClientIds}
                onChange={setSelectedClientIds}
                label="Selecione os clientes desta tarefa única *"
              />

              {/* Optional Immediate File Attachment */}
              <div className="p-3.5 rounded-xl border border-dashed border-amber-500/50 bg-amber-500/5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Anexar documento agora (opcional)</span>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => setSingleFile(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                    Procurar arquivo...
                  </button>
                </div>
                {singleFile ? (
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-emerald-500/40 text-xs">
                    <span className="font-mono text-emerald-700 dark:text-emerald-300 truncate">
                      {singleFile.name} ({Math.max(1, Math.round(singleFile.size / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() => setSingleFile(null)}
                      className="text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Se anexar um arquivo agora, a tarefa já nasce concluída e publicada no Cofre/Portal (se for Guia ou Doc p/ Cliente).
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Observação (opcional)
                </label>
                <input
                  type="text"
                  value={singleNote}
                  onChange={(e) => setSingleNote(e.target.value)}
                  placeholder="Ex.: Guia retificada conforme solicitação."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                />
              </div>
            </>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow cursor-pointer disabled:opacity-50"
            >
              {saving
                ? 'Salvando...'
                : isEditing
                  ? 'Salvar Alterações'
                  : mode === 'single'
                    ? singleFile
                      ? 'Criar Tarefa & Enviar Arquivo'
                      : 'Criar Tarefa Única'
                    : 'Salvar Regra Recorrente'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
