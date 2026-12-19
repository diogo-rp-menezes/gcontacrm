import React, { useEffect } from 'react';
import { X, AlertCircle, CheckCircle2, Clock, PauseCircle, XCircle } from 'lucide-react';
import type { ObligationStatus, RequestStatus, SlaStatus } from '../types/crm';
import { REQUEST_STATUS_LABELS } from '../types/crm';

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  maxWidth = 'max-w-2xl',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#182027]`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h3 id="modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h3>
            {subtitle && (
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">{children}</div>

        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirmar',
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      maxWidth="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors ${
              danger
                ? 'bg-red-700 hover:bg-red-800'
                : 'bg-[#0f766e] hover:bg-[#0d655e]'
            }`}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">{message}</p>
    </Modal>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center justify-between gap-4 py-2.5 select-none">
      <div className="min-w-0">
        <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
          {label}
        </span>
        {description && (
          <span className="block text-xs text-slate-500 dark:text-slate-400">{description}</span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e] disabled:opacity-50 ${
          checked ? 'bg-[#0f766e] dark:bg-[#2dd4bf]' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform dark:bg-slate-950 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </label>
  );
}

export function RequestStatusLabel({ status }: { status: RequestStatus }) {
  const styles: Record<RequestStatus, { color: string; icon: React.ReactNode }> = {
    OPEN: {
      color: 'text-amber-700 dark:text-amber-400',
      icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
    },
    IN_PROGRESS: {
      color: 'text-[#0f766e] dark:text-[#2dd4bf]',
      icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
    },
    WAITING_CLIENT: {
      color: 'text-sky-700 dark:text-sky-400',
      icon: <PauseCircle className="h-3.5 w-3.5 shrink-0" />,
    },
    DONE: {
      color: 'text-emerald-700 dark:text-emerald-400',
      icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />,
    },
    CANCELLED: {
      color: 'text-slate-500 dark:text-slate-400',
      icon: <XCircle className="h-3.5 w-3.5 shrink-0" />,
    },
  };

  const cfg = styles[status] || styles.OPEN;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${cfg.color}`}>
      {cfg.icon}
      {REQUEST_STATUS_LABELS[status]}
    </span>
  );
}

export function SlaLabel({
  status,
  slaStatus,
  dueAt,
}: {
  status: RequestStatus;
  slaStatus: SlaStatus;
  dueAt: string;
}) {
  if (status === 'DONE') {
    return (
      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        Concluída no prazo
      </span>
    );
  }
  if (status === 'CANCELLED') {
    return (
      <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">—</span>
    );
  }
  if (slaStatus === 'paused') {
    return (
      <span className="text-xs font-semibold text-sky-700 dark:text-sky-400 whitespace-nowrap">
        SLA pausado
      </span>
    );
  }

  const diffDays = Math.ceil((new Date(dueAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  if (slaStatus === 'late' || diffDays < 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400 tabular-nums whitespace-nowrap">
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        Atrasada {Math.abs(diffDays)}d
      </span>
    );
  }
  if (slaStatus === 'at_risk' || diffDays <= 1) {
    return (
      <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
        Vence em {Math.max(1, diffDays)}d
      </span>
    );
  }
  return (
    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
      {diffDays}d restantes
    </span>
  );
}

export function ObligationStatusLabel({
  status,
  daysRemaining,
}: {
  status: ObligationStatus;
  daysRemaining?: number;
}) {
  if (status === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Cumprida
      </span>
    );
  }
  if (status === 'late') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400 tabular-nums whitespace-nowrap">
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        Em atraso
      </span>
    );
  }
  if (typeof daysRemaining === 'number' && daysRemaining <= 3) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        Alerta · {daysRemaining <= 0 ? 'Hoje' : `${daysRemaining}d`}
      </span>
    );
  }
  return (
    <span className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
      Pendente{typeof daysRemaining === 'number' ? ` · ${daysRemaining}d` : ''}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-[#182027]">
      <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h4>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed right-5 bottom-5 z-50 flex flex-col gap-2 max-w-sm" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${
            t.tone === 'error'
              ? 'border-red-300 bg-red-950 text-red-50 dark:border-red-800'
              : 'border-teal-800/40 bg-[#12343b] text-[#e6f4f3]'
          }`}
        >
          <span className="leading-snug">{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Fechar aviso"
            className="text-white/70 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function formatDateBR(iso: string): string {
  if (!iso) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatTimeBR(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTimeBR(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `${dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}
