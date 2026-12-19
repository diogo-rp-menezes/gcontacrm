import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Globe,
  Monitor,
  ShieldAlert,
  User,
} from 'lucide-react';
import {
  AUDIT_CATEGORY_LABELS,
  AUDIT_SEVERITY_LABELS,
  categorizeAuditAction,
  classifyAuditSeverity,
  computeAuditDiff,
  formatAuditActionLabel,
  formatEntityTypeLabel,
} from '../lib/auditHub';
import type { AuditLog } from '../types/crm';

interface AuditDetailPanelProps {
  log: AuditLog | null;
  onCopy?: (msg: string) => void;
}

export const AuditDetailPanel: React.FC<AuditDetailPanelProps> = ({ log, onCopy }) => {
  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const diffEntries = useMemo(
    () => (log ? computeAuditDiff(log.before, log.after) : []),
    [log?.id, log?.before, log?.after],
  );

  if (!log) {
    return (
      <div
        data-testid="audit-detail-panel"
        className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2"
      >
        <ShieldAlert className="w-6 h-6 text-slate-400 mx-auto" />
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          Selecione um evento de auditoria
        </p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Clique em qualquer linha da tabela ao lado para inspecionar as alterações (antes e depois)
          e os metadados de origem.
        </p>
      </div>
    );
  }

  const category = categorizeAuditAction(log.action, log.entity_type);
  const severity = classifyAuditSeverity(log.action);
  const severityDotClass =
    severity === 'critical'
      ? 'bg-rose-500'
      : severity === 'warning'
        ? 'bg-amber-500'
        : 'bg-emerald-500';
  const severityTextClass =
    severity === 'critical'
      ? 'text-rose-600 dark:text-rose-400'
      : severity === 'warning'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-emerald-700 dark:text-emerald-400';

  const handleCopyId = () => {
    navigator.clipboard.writeText(log.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
    onCopy?.('ID do evento copiado!');
  };

  return (
    <div
      data-testid="audit-detail-panel"
      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {AUDIT_CATEGORY_LABELS[category]}
          </span>
          <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${severityTextClass}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${severityDotClass}`} />
            <span>{AUDIT_SEVERITY_LABELS[severity]}</span>
          </span>
        </div>

        <h2 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
          {formatAuditActionLabel(log.action)}
        </h2>
        <div className="flex items-center justify-between gap-2">
          <code className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
            {log.action}
          </code>
          <button
            type="button"
            onClick={handleCopyId}
            aria-label="Copiar ID do evento"
            className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            {copiedId ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copiedId ? 'Copiado' : 'ID'}</span>
          </button>
        </div>
      </div>

      {/* Metadata */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 grid grid-cols-1 gap-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <User className="w-3.5 h-3.5" />
            <span>Responsável</span>
          </span>
          <span className="font-semibold text-slate-900 dark:text-white truncate">
            {log.actor_name}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5" />
            <span>Data / Hora</span>
          </span>
          <span className="font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-200">
            {new Date(log.created_at).toLocaleString('pt-BR')}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500 dark:text-slate-400">Entidade</span>
          <span className="text-right min-w-0">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {formatEntityTypeLabel(log.entity_type)}
            </span>
            <span className="block text-[10px] font-mono text-slate-400 truncate max-w-[190px]">
              {log.entity_id}
            </span>
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <Globe className="w-3.5 h-3.5" />
            <span>IP</span>
          </span>
          <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
            {log.ip || '127.0.0.1'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
            <Monitor className="w-3.5 h-3.5" />
            <span>Origem</span>
          </span>
          <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[200px]" title={log.user_agent}>
            {log.user_agent || 'ContaCRM-Web'}
          </span>
        </div>
      </div>

      {/* Diff Inspector */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-slate-900 dark:text-white">
            Alterações Registradas ({diffEntries.length})
          </h3>
        </div>

        {diffEntries.length === 0 ? (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            Este evento não possui diferenças de campos (antes/depois) registradas.
          </div>
        ) : (
          <div
            data-testid="audit-diff-list"
            className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden"
          >
            {diffEntries.map((item) => (
              <div key={item.field} className="p-2.5 bg-slate-50/40 dark:bg-slate-950/40 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
                    {item.field}
                  </span>
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      item.changeType === 'added'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.changeType === 'removed'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {item.changeType === 'added'
                      ? 'Adicionado'
                      : item.changeType === 'removed'
                        ? 'Removido'
                        : 'Alterado'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                  <div className="px-2 py-1 rounded bg-rose-500/5 border border-rose-500/15 text-slate-600 dark:text-slate-300 break-words">
                    <span className="block text-[9px] font-sans uppercase text-slate-400">Antes</span>
                    {item.before}
                  </div>
                  <div className="px-2 py-1 rounded bg-emerald-500/5 border border-emerald-500/20 text-slate-900 dark:text-white break-words">
                    <span className="block text-[9px] font-sans uppercase text-slate-400">Depois</span>
                    {item.after}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Collapsible Raw JSON */}
        {(log.before || log.after) && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowRawJson((v) => !v)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between cursor-pointer"
            >
              <span>Dados completos (JSON)</span>
              {showRawJson ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            {showRawJson && (
              <pre className="mt-2 p-2.5 rounded-lg bg-slate-950 text-slate-200 text-[10px] font-mono overflow-x-auto max-h-48 leading-relaxed">
                {JSON.stringify({ before: log.before, after: log.after }, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
