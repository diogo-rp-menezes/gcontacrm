import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import {
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  reorderFields,
  slugifyFieldKey,
} from '../lib/requestCatalog';
import type { FieldType, RequestTypeField } from '../types/crm';

interface DynamicFieldsBuilderProps {
  fields: RequestTypeField[];
  onChange: (next: RequestTypeField[]) => void;
  instructions?: string;
}

const QUICK_PRESETS: { label: string; field_type: FieldType; required: boolean; options?: string[] }[] = [
  { label: 'Competência (MM/AAAA)', field_type: 'text', required: true },
  { label: 'Finalidade / Observações', field_type: 'textarea', required: false },
  { label: 'Valor estimado (R$)', field_type: 'number', required: false },
  { label: 'Data de referência', field_type: 'date', required: true },
  { label: 'Documento anexo', field_type: 'file', required: false },
];

export const DynamicFieldsBuilder: React.FC<DynamicFieldsBuilderProps> = ({
  fields,
  onChange,
  instructions,
}) => {
  const [mode, setMode] = useState<'builder' | 'preview'>('builder');
  const [customKeys, setCustomKeys] = useState<Record<number, boolean>>({});
  const [optionDrafts, setOptionDrafts] = useState<Record<number, string>>({});

  const addField = (preset?: (typeof QUICK_PRESETS)[number]) => {
    const label = preset?.label || '';
    const existingKeys = fields.map((f) => f.key);
    const key = label ? slugifyFieldKey(label, existingKeys) : slugifyFieldKey(`campo_${fields.length + 1}`, existingKeys);
    const next: RequestTypeField[] = [
      ...fields,
      {
        key,
        label,
        field_type: preset?.field_type || 'text',
        options: preset?.options || [],
        required: preset?.required ?? false,
        position: fields.length + 1,
        validation: {},
      },
    ];
    onChange(next);
    setMode('builder');
  };

  const updateField = (index: number, patch: Partial<RequestTypeField>) => {
    const next = fields.map((f, idx) => {
      if (idx !== index) return f;
      const merged: RequestTypeField = { ...f, ...patch };
      if (patch.label !== undefined && !customKeys[index]) {
        const otherKeys = fields.filter((_, i) => i !== index).map((item) => item.key);
        merged.key = patch.label.trim() ? slugifyFieldKey(patch.label, otherKeys) : `campo_${index + 1}`;
      }
      if (patch.field_type === 'select' && (!merged.options || merged.options.length === 0)) {
        merged.options = ['Opção 1', 'Opção 2'];
      }
      if (patch.field_type && patch.field_type !== 'select') {
        merged.options = [];
      }
      return merged;
    });
    onChange(next);
  };

  const removeField = (index: number) => {
    const next = fields
      .filter((_, idx) => idx !== index)
      .map((f, idx) => ({ ...f, position: idx + 1 }));
    onChange(next);
    setCustomKeys({});
    setOptionDrafts({});
  };

  const duplicateField = (index: number) => {
    const source = fields[index];
    if (!source) return;
    const existingKeys = fields.map((f) => f.key);
    const clone: RequestTypeField = {
      ...source,
      id: undefined,
      key: slugifyFieldKey(`${source.key}_copia`, existingKeys),
      label: `${source.label} (Cópia)`,
      options: [...(source.options || [])],
      validation: { ...(source.validation || {}) },
      position: index + 2,
    };
    const next = [...fields];
    next.splice(index + 1, 0, clone);
    onChange(next.map((f, idx) => ({ ...f, position: idx + 1 })));
  };

  const moveField = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= fields.length) return;
    onChange(reorderFields(fields, index, target));
  };

  const commitOptionsText = (index: number, raw: string) => {
    setOptionDrafts((prev) => ({ ...prev, [index]: raw }));
    const parsed = Array.from(
      new Set(
        raw
          .split(/[\n,]+/)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    );
    updateField(index, { options: parsed });
  };

  return (
    <div className="space-y-4" data-testid="dynamic-fields-builder">
      {/* Mode switch + add button */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setMode('builder')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              mode === 'builder'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            Construtor ({fields.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              mode === 'preview'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Pré-visualização
          </button>
        </div>

        <button
          type="button"
          onClick={() => addField()}
          data-testid="add-dynamic-field-btn"
          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Adicionar Campo
        </button>
      </div>

      {mode === 'builder' ? (
        <>
          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 mr-1">Atalhos:</span>
            {QUICK_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => addField(preset)}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-amber-500/60 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
              >
                + {preset.label}
              </button>
            ))}
          </div>

          {fields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nenhum campo dinâmico configurado
              </p>
              <p className="text-[11px] text-slate-500">
                Adicione campos personalizados para coletar dados estruturados na abertura da solicitação.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
              {fields.map((field, idx) => {
                const optionsText =
                  optionDrafts[idx] !== undefined
                    ? optionDrafts[idx]
                    : (field.options || []).join(', ');
                const placeholderVal =
                  typeof field.validation?.placeholder === 'string'
                    ? field.validation.placeholder
                    : '';

                return (
                  <div
                    key={`${idx}-${field.id || 'new'}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-semibold text-amber-600 dark:text-amber-400">
                        Campo #{idx + 1} · {FIELD_TYPE_LABELS[field.field_type]}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveField(idx, -1)}
                          disabled={idx === 0}
                          title="Mover para cima"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveField(idx, 1)}
                          disabled={idx === fields.length - 1}
                          title="Mover para baixo"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateField(idx)}
                          title="Duplicar campo"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeField(idx)}
                          title="Remover campo"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Rótulo exibido *
                        </label>
                        <input
                          type="text"
                          value={field.label}
                          onChange={(e) => updateField(idx, { label: e.target.value })}
                          placeholder="Ex.: Tipo de certidão"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Tipo de entrada
                        </label>
                        <select
                          value={field.field_type}
                          onChange={(e) =>
                            updateField(idx, { field_type: e.target.value as FieldType })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {FIELD_TYPES.map((ft) => (
                            <option key={ft} value={ft}>
                              {FIELD_TYPE_LABELS[ft]}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-3 flex items-end pb-1">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={Boolean(field.required)}
                            onChange={(e) => updateField(idx, { required: e.target.checked })}
                            className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                          />
                          Obrigatório
                        </label>
                      </div>

                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Chave técnica (snake_case)
                        </label>
                        <input
                          type="text"
                          value={field.key}
                          onChange={(e) => {
                            setCustomKeys((prev) => ({ ...prev, [idx]: true }));
                            updateField(idx, { key: e.target.value });
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] text-slate-800 dark:text-slate-200"
                        />
                      </div>

                      <div className="sm:col-span-7">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Dica / Placeholder (opcional)
                        </label>
                        <input
                          type="text"
                          value={placeholderVal}
                          onChange={(e) =>
                            updateField(idx, {
                              validation: { ...(field.validation || {}), placeholder: e.target.value },
                            })
                          }
                          placeholder="Texto auxiliar exibido dentro do campo"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>

                      {field.field_type === 'select' && (
                        <div className="sm:col-span-12">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                            Opções da lista (separadas por vírgula ou quebra de linha) *
                          </label>
                          <input
                            type="text"
                            value={optionsText}
                            onChange={(e) => commitOptionsText(idx, e.target.value)}
                            placeholder="Federal, Estadual, Municipal"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3.5 max-h-[420px] overflow-y-auto"
          data-testid="dynamic-fields-preview"
        >
          <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
            <h4 className="text-xs font-bold text-slate-900 dark:text-white">
              Pré-visualização na Abertura de Solicitação
            </h4>
            {instructions && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/60 rounded-lg px-2.5 py-1.5">
                {instructions}
              </p>
            )}
          </div>

          {fields.length === 0 ? (
            <p className="text-xs text-slate-500">
              Este serviço não possui campos extras — apenas cliente, prioridade e descrição livre.
            </p>
          ) : (
            fields.map((f, idx) => {
              const ph = typeof f.validation?.placeholder === 'string' ? f.validation.placeholder : '';
              return (
                <div key={`${f.key}-${idx}`} className="space-y-1 text-xs">
                  {f.field_type === 'checkbox' ? (
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                      <input type="checkbox" disabled className="rounded border-slate-300" />
                      {f.label || `Campo ${idx + 1}`} {f.required && <span className="text-rose-500">*</span>}
                    </label>
                  ) : (
                    <>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300">
                        {f.label || `Campo ${idx + 1}`} {f.required && <span className="text-rose-500">*</span>}
                      </label>
                      {f.field_type === 'textarea' ? (
                        <textarea
                          disabled
                          rows={2}
                          placeholder={ph || 'Resposta em texto longo...'}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500"
                        />
                      ) : f.field_type === 'select' ? (
                        <select
                          disabled
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500"
                        >
                          <option>Selecione...</option>
                          {(f.options || []).map((opt) => (
                            <option key={opt}>{opt}</option>
                          ))}
                        </select>
                      ) : f.field_type === 'file' ? (
                        <div className="px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-500">
                          Área de envio de anexo após criação da solicitação
                        </div>
                      ) : (
                        <input
                          disabled
                          type={
                            f.field_type === 'number'
                              ? 'number'
                              : f.field_type === 'date'
                                ? 'date'
                                : 'text'
                          }
                          placeholder={ph || 'Preenchido pelo cliente ou analista'}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500"
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
