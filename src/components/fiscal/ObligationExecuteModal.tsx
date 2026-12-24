import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  FileCheck2,
  FolderOpen,
  Lock,
  Mail,
  MessageCircle,
  Paperclip,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import type { Obligation } from '../../types/crm';
import { api } from '../../lib/api';

interface ObligationExecuteModalProps {
  obligation: Obligation;
  onClose: () => void;
  onExecuted: (updated: Obligation, message: string) => void;
}

function centsToBrlInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2).replace('.', ',');
}

export const ObligationExecuteModal: React.FC<ObligationExecuteModalProps> = ({
  obligation,
  onClose,
  onExecuted,
}) => {
  const mode = obligation.delivery_mode || 'internal';
  const isTax = mode === 'client_tax';
  const isDoc = mode === 'client_doc';
  const isInternal = mode === 'internal';
  const alreadyPublished = Boolean(obligation.published_to_client_at);

  const [file, setFile] = useState<File | null>(null);
  const [dueDate, setDueDate] = useState(obligation.due_date);
  const [amountBrl, setAmountBrl] = useState(centsToBrlInput(obligation.tax_amount_cents));
  const [note, setNote] = useState(obligation.completion_note || '');
  const [notifyEmail, setNotifyEmail] = useState(false);
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(
    Boolean(obligation.client_notify_whatsapp),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const targetFolder =
    obligation.vault_folder_name ||
    (isTax
      ? `Fiscal / Guias ${obligation.code}`
      : isDoc
        ? `Documentos / ${obligation.code}`
        : `Interno / Recibos ${obligation.code}`);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('due_date', dueDate);
      fd.append('completion_note', note.trim());
      fd.append('publish_to_client', isInternal ? 'false' : 'true');
      if (!isInternal) {
        fd.append('notify_email', notifyEmail ? 'true' : 'false');
        fd.append('notify_whatsapp', notifyWhatsapp ? 'true' : 'false');
      }
      if (isTax && amountBrl.trim()) {
        const parsed = Number(amountBrl.replace(/\./g, '').replace(',', '.'));
        if (Number.isFinite(parsed) && parsed >= 0) {
          fd.append('tax_amount_cents', String(Math.round(parsed * 100)));
        }
      }
      if (file) {
        fd.append('file', file);
      }

      const updated = await api.executeObligation(obligation.id, fd);
      const extras: string[] = [];
      if (!isInternal && notifyEmail) extras.push('E-mail');
      if (!isInternal && notifyWhatsapp) extras.push('WhatsApp');
      const extraSuffix = extras.length > 0 ? ` + enviado via ${extras.join(' e ')}` : '';
      const msg = alreadyPublished
        ? `${obligation.code} (${obligation.client_name}) retificada e atualizada no Portal${extraSuffix}.`
        : isInternal
          ? `Rotina interna ${obligation.code} concluída com sucesso.`
          : `${obligation.code} baixada e publicada para ${obligation.client_name}${extraSuffix}!`;
      onExecuted(updated, msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar rotina.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0D1321] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[11px] font-bold">
                {obligation.code}
              </span>
              {obligation.department_name && (
                <span className="text-[11px] text-slate-500">{obligation.department_name}</span>
              )}
              <span className="text-[11px] text-slate-400">• Comp. {obligation.competence}</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {obligation.name}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cliente: <strong className="text-slate-800 dark:text-slate-200">{obligation.client_name}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-medium">
              {error}
            </div>
          )}

          {/* Native File Picker */}
          <div className="p-3.5 rounded-xl border border-dashed border-amber-500/50 bg-amber-500/5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                {isInternal ? <Lock className="w-3.5 h-3.5" /> : <Paperclip className="w-3.5 h-3.5" />}
                <span>
                  {isTax
                    ? alreadyPublished
                      ? 'Anexar Guia Retificada (substitui no Portal)'
                      : 'Anexar Guia de Imposto (PDF)'
                    : isDoc
                      ? alreadyPublished
                        ? 'Anexar Documento Atualizado'
                        : 'Anexar Documento / Relatório para o Cliente'
                      : 'Anexar Recibo de Transmissão (opcional — 100% interno)'}
                </span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                Procurar arquivo...
              </button>
            </div>

            {file ? (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-emerald-500/40 text-xs">
                <span className="flex items-center gap-2 font-mono text-emerald-700 dark:text-emerald-300 truncate">
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{file.name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="text-slate-400 hover:text-rose-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : obligation.document_name ? (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300">
                <FileCheck2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="truncate">Arquivo atual: {obligation.document_name}</span>
              </div>
            ) : null}

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pasta Cofre: <strong className="text-slate-700 dark:text-slate-300">{targetFolder}</strong>{' '}
              ({isInternal ? 'visibilidade restrita à equipe' : 'aprovado automaticamente, sem poluir a Triagem'}).
            </p>
          </div>

          {/* Due date & Tax Amount */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {isTax ? 'Data de Vencimento Real' : 'Prazo'}
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
              />
            </div>
            {isTax && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Valor da Guia (R$)
                </label>
                <input
                  type="text"
                  value={amountBrl}
                  onChange={(e) => setAmountBrl(e.target.value)}
                  placeholder="Ex.: 1.480,50"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {isInternal ? 'Observação interna (opcional)' : 'Mensagem para o cliente (opcional)'}
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isInternal
                  ? 'Ex.: Transmitido sem pendências no e-CAC.'
                  : 'Ex.: Guia disponível para pagamento até o vencimento.'
              }
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs resize-none"
            />
          </div>

          {!isInternal && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                Envio Externo Opcional (com PDF anexo)
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyEmail}
                    onChange={(e) => setNotifyEmail(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-600 cursor-pointer"
                  />
                  <Mail className="w-3.5 h-3.5 text-sky-500" />
                  <span>Enviar por E-mail</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyWhatsapp}
                    onChange={(e) => setNotifyWhatsapp(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-600 cursor-pointer"
                  />
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Enviar por WhatsApp</span>
                  {obligation.client_notify_whatsapp && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                      Preferência do cliente
                    </span>
                  )}
                </label>
              </div>
            </div>
          )}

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
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow cursor-pointer disabled:opacity-50"
            >
              {alreadyPublished ? (
                <RefreshCw className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              {saving
                ? 'Processando...'
                : alreadyPublished
                  ? 'Retificar & Notificar Cliente'
                  : isInternal
                    ? 'Concluir Rotina Interna'
                    : file
                      ? 'Anexar, Baixar & Publicar'
                      : 'Baixar & Publicar no Portal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
