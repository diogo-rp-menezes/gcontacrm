import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Inbox,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Client, DocumentModel, SmartInboxItem } from '../../types/crm';
import { api } from '../../lib/api';

interface SmartInboxPanelProps {
  items: SmartInboxItem[];
  models: DocumentModel[];
  clients: Client[];
  onRefresh: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

export const SmartInboxPanel: React.FC<SmartInboxPanelProps> = ({
  items,
  models,
  clients,
  onRefresh,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'duplicate' | 'approved' | 'all'>('pending');
  const [uploading, setUploading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [notifyEmail, setNotifyEmail] = useState(false);
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const counts = useMemo(() => {
    let pending = 0;
    let duplicate = 0;
    let approved = 0;
    for (const item of items) {
      if (item.status === 'pending_review') pending += 1;
      else if (item.status === 'duplicate') duplicate += 1;
      else if (item.status === 'approved') approved += 1;
    }
    return { pending, duplicate, approved, all: items.length };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (statusFilter === 'pending') return items.filter((i) => i.status === 'pending_review');
    if (statusFilter === 'duplicate') return items.filter((i) => i.status === 'duplicate');
    if (statusFilter === 'approved') return items.filter((i) => i.status === 'approved');
    return items;
  }, [items, statusFilter]);

  const approvableSelectedIds = useMemo(
    () =>
      filteredItems
        .filter((i) => selectedIds.has(i.id) && i.status !== 'approved' && Boolean(i.matched_client_id))
        .map((i) => i.id),
    [filteredItems, selectedIds],
  );

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploading(true);
    try {
      const res = await api.uploadSmartInboxBatch(files);
      onNotify(
        'success',
        `${res.count} arquivo(s) analisado(s) e classificado(s) na Caixa de Entrada!`,
      );
      setStatusFilter('pending');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao processar lote de arquivos.');
    } finally {
      setUploading(false);
    }
  };

  const handleInlinePatch = async (id: string, patch: Record<string, unknown>) => {
    setBusyId(id);
    try {
      await api.updateSmartInboxItem(id, patch);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveOne = async (item: SmartInboxItem) => {
    setBusyId(item.id);
    try {
      await api.approveSmartInboxItem(item.id, {
        notify_email: notifyEmail,
        notify_whatsapp: notifyWhatsapp,
      });
      const channels = [notifyEmail && 'E-mail', notifyWhatsapp && 'WhatsApp'].filter(Boolean);
      const extra = channels.length > 0 ? ` + disparado via ${channels.join(' e ')}` : '';
      onNotify(
        'success',
        `${item.original_filename} aprovado, arquivado no Cofre e publicado para ${item.matched_client_name || 'o cliente'}${extra}!`,
      );
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Não foi possível aprovar este item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveBatch = async () => {
    if (approvableSelectedIds.length === 0) return;
    setBatchBusy(true);
    try {
      const res = await api.approveSmartInboxBatch(approvableSelectedIds, {
        notify_email: notifyEmail,
        notify_whatsapp: notifyWhatsapp,
      });
      const channelNotes: string[] = [];
      if (res.email_dispatched) channelNotes.push(`${res.email_dispatched} e-mail(s)`);
      if (res.whatsapp_dispatched) channelNotes.push(`${res.whatsapp_dispatched} WhatsApp`);
      const extra = channelNotes.length > 0 ? ` · ${channelNotes.join(' e ')} disparado(s)` : '';
      onNotify(
        'success',
        `Lote concluído: ${res.approved_count} documento(s) aprovado(s) e enviado(s) aos clientes${extra}${res.skipped_count ? ` (${res.skipped_count} ignorado(s))` : ''}!`,
      );
      setSelectedIds(new Set());
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao aprovar lote.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleDelete = async (item: SmartInboxItem) => {
    setBusyId(item.id);
    try {
      await api.deleteSmartInboxItem(item.id);
      onNotify('success', `Item ${item.original_filename} removido da Caixa de Entrada.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao remover item.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllReady = () => {
    const readyIds = filteredItems
      .filter((i) => i.status === 'pending_review' && Boolean(i.matched_client_id))
      .map((i) => i.id);
    setSelectedIds(new Set(readyIds));
  };

  return (
    <div className="space-y-4">
      {/* Batch Upload Dropzone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handleFilesSelected(e.dataTransfer.files);
        }}
        className="p-5 rounded-xl border-2 border-dashed border-amber-500/40 bg-amber-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Inbox className="w-4 h-4 text-amber-500" />
            <span>Caixa de Entrada Inteligente (Upload em Lote)</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Arraste até 30 PDFs (Guias DAS, GFD, Holerites, Folha de Ponto...) ou selecione do computador. O sistema lê CNPJ, competência, valor, detecta duplicatas (SHA-256) e casa com a Agenda Fiscal.
          </p>
        </div>
        <div className="shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-2 shadow cursor-pointer disabled:opacity-50"
          >
            {uploading ? <Upload className="w-4 h-4 animate-bounce" /> : <FolderOpen className="w-4 h-4" />}
            <span>{uploading ? 'Analisando lote...' : 'Procurar arquivos em lote...'}</span>
          </button>
        </div>
      </div>

      {/* Filter Pills + Batch Approve Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-800 text-xs font-semibold">
          {(
            [
              { id: 'pending' as const, label: 'Pendentes', count: counts.pending },
              { id: 'duplicate' as const, label: 'Duplicatas SHA-256', count: counts.duplicate },
              { id: 'approved' as const, label: 'Aprovados', count: counts.approved },
              { id: 'all' as const, label: 'Todos', count: counts.all },
            ]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                statusFilter === tab.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label} <span className="font-mono opacity-80">({tab.count})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
            <span className="text-slate-400">Ao aprovar, enviar anexo via:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyEmail}
                onChange={(e) => setNotifyEmail(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-emerald-600 cursor-pointer"
              />
              <Mail className="w-3.5 h-3.5 text-sky-500" />
              <span>E-mail</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyWhatsapp}
                onChange={(e) => setNotifyWhatsapp(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-emerald-600 cursor-pointer"
              />
              <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
              <span>WhatsApp</span>
            </label>
            {notifyWhatsapp && (
              <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                (anti-ban: pausa 4–8s, máx. 10/lote)
              </span>
            )}
          </div>
          {counts.pending > 0 && statusFilter === 'pending' && (
            <button
              type="button"
              onClick={selectAllReady}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Selecionar prontos
            </button>
          )}
          {approvableSelectedIds.length > 0 && (
            <button
              type="button"
              disabled={batchBusy || (notifyWhatsapp && approvableSelectedIds.length > 10)}
              title={
                notifyWhatsapp && approvableSelectedIds.length > 10
                  ? 'Limite anti-ban: no máximo 10 documentos por lote com WhatsApp ativado.'
                  : undefined
              }
              onClick={() => void handleApproveBatch()}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {batchBusy
                  ? 'Aprovando lote...'
                  : notifyWhatsapp && approvableSelectedIds.length > 10
                    ? `Máx. 10 c/ WhatsApp (${approvableSelectedIds.length})`
                    : `Aprovar & Enviar (${approvableSelectedIds.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Items List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        {filteredItems.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Nenhum documento nesta fila. Suba guias ou relatórios acima para iniciar o casamento automático.
          </div>
        ) : (
          filteredItems.map((item) => {
            const isBusy = busyId === item.id;
            const isApproved = item.status === 'approved';
            const isDuplicate = item.status === 'duplicate';
            const scoreTone =
              item.confidence_score >= 80
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : item.confidence_score >= 50
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300';

            return (
              <div key={item.id} className="p-4 space-y-3 text-xs">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {!isApproved && (
                      <input
                        type="checkbox"
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleSelect(item.id)}
                        className="mt-1 rounded border-slate-300 dark:border-slate-700 accent-emerald-600 cursor-pointer shrink-0"
                      />
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-white truncate">
                          {item.original_filename}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full font-mono text-[10px] font-bold ${scoreTone}`}>
                          <Sparkles className="w-3 h-3 inline mr-0.5" />
                          {item.confidence_score}%
                        </span>
                        {isDuplicate && (
                          <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-bold inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            Duplicata SHA-256
                          </span>
                        )}
                        {item.is_rectification && !isApproved && (
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold inline-flex items-center gap-1">
                            <RefreshCw className="w-3 h-3" />
                            Retificação
                          </span>
                        )}
                        {isApproved && (
                          <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            Aprovado & Publicado
                          </span>
                        )}
                      </div>
                      {item.signals.length > 0 && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.signals.join(' • ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!isApproved && (
                      <button
                        type="button"
                        disabled={isBusy || !item.matched_client_id}
                        onClick={() => void handleApproveOne(item)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{item.is_rectification ? 'Retificar & Enviar' : 'Aprovar & Enviar'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(item)}
                      className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-500/40 cursor-pointer"
                      title="Descartar item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Inline editable match fields */}
                {!isApproved && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pl-6">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Modelo
                      </label>
                      <select
                        value={item.matched_model_id || ''}
                        disabled={isBusy}
                        onChange={(e) =>
                          void handleInlinePatch(item.id, { matched_model_id: e.target.value || null })
                        }
                        className="w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        <option value="">Selecionar modelo...</option>
                        {models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.code} — {m.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Cliente *
                      </label>
                      <select
                        value={item.matched_client_id || ''}
                        disabled={isBusy}
                        onChange={(e) =>
                          void handleInlinePatch(item.id, { matched_client_id: e.target.value || null })
                        }
                        className={`w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border text-xs ${
                          item.matched_client_id
                            ? 'border-slate-300 dark:border-slate-700'
                            : 'border-rose-500/60'
                        }`}
                      >
                        <option value="">Selecionar cliente...</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.trade_name || c.legal_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Competência
                      </label>
                      <input
                        type="month"
                        defaultValue={item.extracted_competence || ''}
                        disabled={isBusy}
                        onBlur={(e) => {
                          if (e.target.value !== (item.extracted_competence || '')) {
                            void handleInlinePatch(item.id, {
                              extracted_competence: e.target.value || null,
                            });
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Vencimento
                      </label>
                      <input
                        type="date"
                        defaultValue={item.extracted_due_date || ''}
                        disabled={isBusy}
                        onBlur={(e) => {
                          if (e.target.value !== (item.extracted_due_date || '')) {
                            void handleInlinePatch(item.id, {
                              extracted_due_date: e.target.value || null,
                            });
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Valor (R$)
                      </label>
                      <input
                        type="text"
                        defaultValue={
                          item.extracted_amount_cents !== null
                            ? (item.extracted_amount_cents / 100).toFixed(2).replace('.', ',')
                            : ''
                        }
                        placeholder="0,00"
                        disabled={isBusy}
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          if (!raw) return;
                          const parsed = Number(raw.replace(/\./g, '').replace(',', '.'));
                          if (Number.isFinite(parsed) && parsed >= 0) {
                            const cents = Math.round(parsed * 100);
                            if (cents !== item.extracted_amount_cents) {
                              void handleInlinePatch(item.id, { extracted_amount_cents: cents });
                            }
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
