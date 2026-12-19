import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  History,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatIsoDateBr, formatMessageTimestampBr } from '../lib/domain';
import {
  SHARE_EVENT_LABELS,
  SHARE_STATUS_LABELS,
  computeShareStatus,
  formatShareExpiryPt,
  validateMaxAccesses,
  validateSharePasscode,
} from '../lib/sharesHub';
import type {
  DocumentShareDetail,
  DocumentShareEvent,
  DocumentShareEventType,
  DocumentShareStatus,
} from '../types/crm';

interface ShareDetailPanelProps {
  shareId: string;
  onClose: () => void;
  onUpdated: () => void;
  onToast: (msg: string) => void;
  onOpenPublicShare?: (token: string) => void;
}

const STATUS_BADGE_CLASSES: Record<DocumentShareStatus, string> = {
  ACTIVE:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  EXPIRING_SOON:
    'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
  EXPIRED: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  LIMIT_REACHED:
    'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  REVOKED:
    'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700',
};

function renderEventIcon(type: DocumentShareEventType) {
  switch (type) {
    case 'VIEW':
      return <Eye className="w-3.5 h-3.5 text-sky-500" />;
    case 'DOWNLOAD':
      return <Download className="w-3.5 h-3.5 text-emerald-500" />;
    case 'UPLOAD':
      return <Upload className="w-3.5 h-3.5 text-indigo-500" />;
    case 'DENIED_PIN':
      return <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />;
    case 'EXPIRED_ATTEMPT':
      return <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />;
    case 'CREATED':
      return <Plus className="w-3.5 h-3.5 text-emerald-500" />;
    case 'RENEWED':
      return <CalendarClock className="w-3.5 h-3.5 text-sky-500" />;
    case 'REVOKED':
      return <Ban className="w-3.5 h-3.5 text-rose-500" />;
    case 'REACTIVATED':
      return <RotateCcw className="w-3.5 h-3.5 text-emerald-500" />;
    default:
      return <History className="w-3.5 h-3.5 text-slate-400" />;
  }
}

export const ShareDetailPanel: React.FC<ShareDetailPanelProps> = ({
  shareId,
  onClose,
  onUpdated,
  onToast,
  onOpenPublicShare,
}) => {
  const [detail, setDetail] = useState<DocumentShareDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [label, setLabel] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [role, setRole] = useState<'reader' | 'writer'>('reader');
  const [maxAccesses, setMaxAccesses] = useState('');
  const [note, setNote] = useState('');

  const [newPasscode, setNewPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [removePasscode, setRemovePasscode] = useState(false);

  const [saving, setSaving] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const hydrateForm = (data: DocumentShareDetail) => {
    setDetail(data);
    setLabel(data.label || '');
    setRecipientEmail(data.recipient_email || '');
    setRole(data.role);
    setMaxAccesses(data.max_accesses ? String(data.max_accesses) : '');
    setNote(data.note || '');
    setNewPasscode('');
    setRemovePasscode(false);
    setConfirmRevoke(false);
  };

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getShareDetail(shareId);
      hydrateForm(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar os detalhes deste link.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [shareId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const fullUrl = detail
    ? `${window.location.origin}${detail.share_path}`
    : '';

  const handleCopy = async () => {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      onToast('Link copiado para a área de transferência.');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast('Não foi possível copiar automaticamente.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setError(null);

    if (!label.trim()) {
      setError('Informe um título para o link.');
      return;
    }

    const maxCheck = validateMaxAccesses(maxAccesses);
    if (!maxCheck.valid) {
      setError(maxCheck.error || 'Limite de acessos inválido.');
      return;
    }

    const pinTrimmed = newPasscode.trim();
    if (pinTrimmed) {
      const pinCheck = validateSharePasscode(pinTrimmed);
      if (!pinCheck.valid) {
        setError(pinCheck.error || 'Código de acesso inválido.');
        return;
      }
    }

    setSaving(true);
    try {
      const payload: Record<string, any> = {
        label: label.trim(),
        recipient_email: recipientEmail.trim() || null,
        role,
        note: note.trim() || null,
        max_accesses: maxAccesses.trim() === '' ? null : Number(maxAccesses),
      };
      if (pinTrimmed) {
        payload.passcode = pinTrimmed;
      } else if (removePasscode) {
        payload.remove_passcode = true;
      }

      const updated = await api.updateShare(detail.id, payload);
      hydrateForm(updated);
      onUpdated();
      onToast('Configurações do link atualizadas com sucesso.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao atualizar o link.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRenew = async (days: number | null) => {
    if (!detail) return;
    setRenewing(true);
    setError(null);
    try {
      const updated = await api.updateShare(
        detail.id,
        days === null ? { clear_expiry: true } : { expires_days: days },
      );
      hydrateForm(updated);
      onUpdated();
      onToast(
        days === null
          ? 'Data de expiração removida.'
          : `Validade renovada por mais ${days} dias.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao renovar a validade.',
      );
    } finally {
      setRenewing(false);
    }
  };

  const handleRevoke = async () => {
    if (!detail) return;
    setTogglingStatus(true);
    setError(null);
    try {
      await api.revokeShareById(detail.id);
      await loadDetail();
      onUpdated();
      onToast('Link revogado imediatamente.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao revogar o link.');
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleReactivate = async () => {
    if (!detail) return;
    setTogglingStatus(true);
    setError(null);
    try {
      await api.reactivateShare(detail.id, 30);
      await loadDetail();
      onUpdated();
      onToast('Link reativado por 30 dias.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao reativar o link.',
      );
    } finally {
      setTogglingStatus(false);
    }
  };

  const status: DocumentShareStatus = detail
    ? detail.status || computeShareStatus(detail)
    : 'ACTIVE';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Detalhes do link compartilhado"
    >
      <div
        className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${STATUS_BADGE_CLASSES[status]}`}
              >
                {SHARE_STATUS_LABELS[status]}
              </span>
              {detail?.has_passcode && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold">
                  <Lock className="w-3 h-3" />
                  Com código
                </span>
              )}
              {detail?.role === 'writer' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-semibold">
                  <Upload className="w-3 h-3" />
                  Leitura e Upload
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold">
                  Somente Leitura
                </span>
              )}
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
              {detail ? detail.label : 'Carregando link...'}
            </h2>
            {detail && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {detail.client_name || 'Cliente'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Folder className="w-3 h-3" />
                  {detail.folder_name || 'Raiz do cofre'}
                </span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400 inline-flex items-center justify-center gap-2 w-full">
              <RefreshCw className="w-4 h-4 animate-spin" />
              Carregando detalhes e histórico...
            </div>
          ) : !detail ? (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-sm text-rose-700 dark:text-rose-300">
              {error || 'Link não encontrado.'}
            </div>
          ) : (
            <>
              {error && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Share URL & Quick Actions */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Link2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs font-mono text-slate-700 dark:text-slate-300 truncate flex-1">
                    {fullUrl}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copied ? 'Copiado' : 'Copiar link'}
                  </button>
                  {onOpenPublicShare && (
                    <button
                      type="button"
                      onClick={() => onOpenPublicShare(detail.token)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Pré-visualizar sala
                    </button>
                  )}
                </div>
              </div>

              {/* Access Metrics */}
              <div className="grid grid-cols-4 gap-2.5">
                <div className="p-3 rounded-lg bg-white dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Acessos
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {detail.access_count}
                    {detail.max_accesses ? (
                      <span className="text-xs font-normal text-slate-400">
                        /{detail.max_accesses}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Views
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                    {detail.views_count ?? 0}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Downloads
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {detail.downloads_count ?? 0}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Uploads
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                    {detail.uploads_count ?? 0}
                  </div>
                </div>
              </div>

              {/* Expiration & Quick Renewal */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/30 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Controle de Validade
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatShareExpiryPt(detail)}
                      {detail.expires_at
                        ? ` (${formatIsoDateBr(detail.expires_at)})`
                        : ''}
                    </p>
                  </div>
                </div>

                {!detail.revoked && (
                  <div className="flex flex-wrap gap-1.5">
                    {[7, 30, 90].map((d) => (
                      <button
                        key={d}
                        type="button"
                        disabled={renewing}
                        onClick={() => handleRenew(d)}
                        className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:border-emerald-400 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                      >
                        +{d} dias
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={renewing}
                      onClick={() => handleRenew(null)}
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                    >
                      Sem expiração
                    </button>
                  </div>
                )}
              </div>

              {/* Editable Form */}
              <form onSubmit={handleSave} className="space-y-4">
                <div className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Configurações e Segurança
                </div>

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="share-edit-label"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Título do compartilhamento
                    </label>
                    <input
                      id="share-edit-label"
                      type="text"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="share-edit-email"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        E-mail destinatário
                      </label>
                      <input
                        id="share-edit-email"
                        type="email"
                        value={recipientEmail}
                        onChange={(e) => setRecipientEmail(e.target.value)}
                        placeholder="opcional@empresa.com"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="share-edit-role"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Permissão
                      </label>
                      <select
                        id="share-edit-role"
                        value={role}
                        onChange={(e) =>
                          setRole(e.target.value as 'reader' | 'writer')
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="reader">Somente Leitura</option>
                        <option value="writer">Leitura e Upload</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="share-edit-max"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Limite máximo de acessos (vazio = ilimitado)
                    </label>
                    <input
                      id="share-edit-max"
                      type="number"
                      min={1}
                      max={10000}
                      value={maxAccesses}
                      onChange={(e) => setMaxAccesses(e.target.value)}
                      placeholder="Sem limite"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                    />
                  </div>

                  {/* Passcode Management */}
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                        Proteção por código (PIN)
                      </span>
                      {detail.has_passcode && !removePasscode ? (
                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Ativo
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {removePasscode ? 'Será removido ao salvar' : 'Aberto'}
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <input
                        id="share-edit-passcode"
                        type={showPasscode ? 'text' : 'password'}
                        value={newPasscode}
                        onChange={(e) => {
                          setNewPasscode(e.target.value);
                          if (e.target.value) setRemovePasscode(false);
                        }}
                        placeholder={
                          detail.has_passcode
                            ? 'Novo código (4 a 32 caracteres) para substituir...'
                            : 'Definir código opcional (4 a 32 caracteres)...'
                        }
                        className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasscode((v) => !v)}
                        aria-label={
                          showPasscode ? 'Ocultar código' : 'Mostrar código'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                      >
                        {showPasscode ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {detail.has_passcode && (
                      <button
                        type="button"
                        onClick={() => {
                          setRemovePasscode((v) => !v);
                          setNewPasscode('');
                        }}
                        className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Unlock className="w-3 h-3" />
                        {removePasscode
                          ? 'Cancelar remoção do código'
                          : 'Remover proteção por código'}
                      </button>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="share-edit-note"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Observação interna
                    </label>
                    <textarea
                      id="share-edit-note"
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ex: enviado ao gerente do banco para análise de crédito..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Salvando...' : 'Salvar alterações'}
                  </button>

                  {detail.revoked ? (
                    <button
                      type="button"
                      disabled={togglingStatus}
                      onClick={handleReactivate}
                      className="px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reativar (+30d)
                    </button>
                  ) : confirmRevoke ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        Revogar agora?
                      </span>
                      <button
                        type="button"
                        disabled={togglingStatus}
                        onClick={handleRevoke}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRevoke(false)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Não
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(true)}
                      className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Revogar link
                    </button>
                  )}
                </div>
              </form>

              {/* Metadata */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Criado por <strong className="text-slate-700 dark:text-slate-300">{detail.created_by}</strong> em{' '}
                  {formatMessageTimestampBr(detail.created_at)}
                </span>
                {detail.revoked_by_name && detail.revoked_at && (
                  <span>
                    Revogado por{' '}
                    <strong className="text-rose-600 dark:text-rose-400">
                      {detail.revoked_by_name}
                    </strong>{' '}
                    em {formatMessageTimestampBr(detail.revoked_at)}
                  </span>
                )}
              </div>

              {/* Access Audit Timeline */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-slate-500" />
                    Histórico de Acessos ({detail.events?.length || 0})
                  </h3>
                </div>

                {!detail.events || detail.events.length === 0 ? (
                  <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nenhum evento registrado para este link até o momento.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {detail.events.map((ev: DocumentShareEvent) => (
                      <div
                        key={ev.id}
                        className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex items-start gap-2.5"
                      >
                        <div className="mt-0.5 shrink-0">
                          {renderEventIcon(ev.event_type)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white">
                              {SHARE_EVENT_LABELS[ev.event_type] ||
                                ev.event_type}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-slate-400">
                              {formatMessageTimestampBr(ev.created_at)}
                            </span>
                          </div>
                          {ev.detail && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                              {ev.detail}
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>{ev.actor_label}</span>
                            <span className="font-mono">{ev.ip_masked}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
