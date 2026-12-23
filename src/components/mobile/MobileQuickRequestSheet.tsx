import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronRight, FileText, Loader2, Paperclip, Search, X } from 'lucide-react';
import { api } from '../../lib/api';
import {
  PRIORITY_LABELS,
  type Client,
  type Me,
  type RequestPriority,
  type RequestType,
} from '../../types/crm';
import { MobileBottomSheet } from './MobileBottomSheet';

interface MobileQuickRequestSheetProps {
  isOpen: boolean;
  onClose: () => void;
  user: Me;
  clients: Client[];
  requestTypes: RequestType[];
  onCreated: (requestId: string, protocol: string) => Promise<void> | void;
  onToast: (msg: string) => void;
}

export const MobileQuickRequestSheet: React.FC<MobileQuickRequestSheetProps> = ({
  isOpen,
  onClose,
  user,
  clients,
  requestTypes,
  onCreated,
  onToast,
}) => {
  const isClient = user.role === 'client_user';
  const [step, setStep] = useState<1 | 2>(1);
  const [typeSearch, setTypeSearch] = useState('');
  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [clientId, setClientId] = useState<string>(user.client_id || clients[0]?.id || '');
  const [priority, setPriority] = useState<RequestPriority>('NORMAL');
  const [fieldsData, setFieldsData] = useState<Record<string, unknown>>({});
  const [initialMessage, setInitialMessage] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const availableTypes = useMemo(() => {
    const activeOnly = requestTypes.filter((rt) => rt.active !== false);
    const pool = activeOnly.length > 0 ? activeOnly : requestTypes;
    if (!isClient) return pool;
    const visibleToClient = pool.filter((rt) => rt.client_visible !== false);
    return visibleToClient.length > 0 ? visibleToClient : pool;
  }, [requestTypes, isClient]);

  const filteredTypes = useMemo(() => {
    const q = typeSearch.trim().toLowerCase();
    if (!q) return availableTypes;
    return availableTypes.filter((rt) =>
      `${rt.name} ${rt.department_name || ''} ${rt.description || ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [availableTypes, typeSearch]);

  const selectedType = useMemo(
    () => availableTypes.find((rt) => rt.id === selectedTypeId) || null,
    [availableTypes, selectedTypeId],
  );

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setTypeSearch('');
    setSelectedTypeId('');
    setClientId(user.client_id || clients[0]?.id || '');
    setPriority('NORMAL');
    setFieldsData({});
    setInitialMessage('');
    setSelectedFile(null);
  }, [isOpen, user.client_id, clients]);

  const handlePickType = (rt: RequestType) => {
    setSelectedTypeId(rt.id);
    setPriority(rt.default_priority || 'NORMAL');
    setFieldsData({});
    setStep(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedType || submitting) return;

    const targetClientId = isClient ? user.client_id || clientId : clientId;
    if (!targetClientId) {
      onToast('Selecione um cliente para abrir a solicitação.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createRequest({
        client_id: targetClientId,
        request_type_id: selectedType.id,
        priority,
        data: fieldsData,
      });

      const trimmedMsg = initialMessage.trim();
      if (trimmedMsg) {
        await api
          .sendRequestMessage(created.id, { body: trimmedMsg, is_internal: false })
          .catch(() => {});
      }

      if (selectedFile) {
        await api.uploadRequestAttachment(created.id, selectedFile).catch(() => {});
      }

      onClose();
      await onCreated(created.id, created.protocol);
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Não foi possível abrir a solicitação. Verifique os campos obrigatórios.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const customFields = (selectedType?.fields || []).filter((f) => f.field_type !== 'file');
  const requireInitialMsg = customFields.length === 0;

  return (
    <MobileBottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={step === 1 ? 'Nova Solicitação' : selectedType?.name || 'Detalhes do Pedido'}
      subtitle={
        step === 1
          ? 'Passo 1 de 2 • Escolha o assunto'
          : `Passo 2 de 2 • ${selectedType?.department_name || 'Atendimento'}`
      }
      testId="mobile-quick-request-sheet"
    >
      {step === 1 ? (
        <div className="space-y-3">
          {availableTypes.length > 5 && (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={typeSearch}
                onChange={(e) => setTypeSearch(e.target.value)}
                placeholder="Filtrar tipo de solicitação..."
                className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              />
            </div>
          )}

          <div className="space-y-2">
            {filteredTypes.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                Nenhum tipo de solicitação encontrado.
              </p>
            ) : (
              filteredTypes.map((rt) => (
                <button
                  key={rt.id}
                  type="button"
                  onClick={() => handlePickType(rt)}
                  className="w-full min-h-[58px] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-3 text-left active:scale-[0.99] transition"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {rt.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {rt.department_name || 'Geral'} • SLA {rt.sla_days} dia(s) útil(eis)
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
              SLA previsto: {selectedType?.sla_days || 1} dia(s) útil(eis)
            </span>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="text-xs font-semibold text-[#D97706] underline py-1 px-2"
            >
              Trocar tipo
            </button>
          </div>

          {selectedType?.instructions && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300">
              {selectedType.instructions}
            </div>
          )}

          {!isClient && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Cliente *
              </label>
              <select
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.trade_name || c.legal_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Prioridade
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['LOW', 'NORMAL', 'HIGH'] as RequestPriority[]).map((prio) => (
                <button
                  key={prio}
                  type="button"
                  onClick={() => setPriority(prio)}
                  className={`min-h-[42px] rounded-xl text-xs font-semibold border transition ${
                    priority === prio
                      ? 'bg-[#D97706] text-white border-[#D97706]'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {PRIORITY_LABELS[prio]}
                </button>
              ))}
            </div>
          </div>

          {customFields.map((field) => {
            const placeholder =
              typeof field.validation?.placeholder === 'string'
                ? field.validation.placeholder
                : undefined;

            if (field.field_type === 'checkbox') {
              return (
                <label
                  key={field.key}
                  className="min-h-[44px] flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  <input
                    type="checkbox"
                    required={field.required}
                    checked={Boolean(fieldsData[field.key])}
                    onChange={(e) =>
                      setFieldsData({ ...fieldsData, [field.key]: e.target.checked })
                    }
                    className="w-4 h-4 rounded border-slate-300 text-amber-600"
                  />
                  <span>
                    {field.label} {field.required && '*'}
                  </span>
                </label>
              );
            }

            return (
              <div key={field.key}>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {field.label} {field.required && '*'}
                </label>
                {field.field_type === 'select' ? (
                  <select
                    required={field.required}
                    value={String(fieldsData[field.key] || '')}
                    onChange={(e) =>
                      setFieldsData({ ...fieldsData, [field.key]: e.target.value })
                    }
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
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
                    placeholder={placeholder}
                    value={String(fieldsData[field.key] || '')}
                    onChange={(e) =>
                      setFieldsData({ ...fieldsData, [field.key]: e.target.value })
                    }
                    className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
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
                    placeholder={placeholder}
                    value={String(fieldsData[field.key] || '')}
                    onChange={(e) =>
                      setFieldsData({ ...fieldsData, [field.key]: e.target.value })
                    }
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                )}
              </div>
            );
          })}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Mensagem inicial {requireInitialMsg ? '*' : '(opcional)'}
            </label>
            <textarea
              rows={3}
              required={requireInitialMsg}
              value={initialMessage}
              onChange={(e) => setInitialMessage(e.target.value)}
              placeholder="Descreva rapidamente o que precisa para agilizar o atendimento..."
              className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Optional Quick Photo / File Attachment */}
          <div className="space-y-2">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
            />
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
            />

            {selectedFile ? (
              <div className="p-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
                  <FileText className="w-4 h-4 shrink-0" />
                  <span className="truncate">{selectedFile.name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  aria-label="Remover anexo"
                  className="p-1 text-slate-500 hover:text-rose-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                >
                  <Camera className="w-4 h-4 text-[#D97706]" />
                  <span>Tirar Foto</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5"
                >
                  <Paperclip className="w-4 h-4 text-emerald-600" />
                  <span>Anexar PDF/Arq</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] rounded-xl bg-[#D97706] hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 shadow"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Abrindo protocolo...</span>
              </>
            ) : (
              <span>Abrir e ir para o Chat →</span>
            )}
          </button>
        </form>
      )}
    </MobileBottomSheet>
  );
};
