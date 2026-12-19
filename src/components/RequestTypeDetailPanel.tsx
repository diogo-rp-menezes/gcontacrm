import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ClipboardList,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  History,
  Pencil,
  Power,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatAuditActionLabel } from '../lib/auditHub';
import {
  computeSlaHealth,
  FIELD_TYPE_LABELS,
  formatAvgResolutionHours,
  SLA_HEALTH_LABELS,
} from '../lib/requestCatalog';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type RequestType,
  type RequestTypeOverview,
} from '../types/crm';

interface RequestTypeDetailPanelProps {
  requestType: RequestType;
  isAdmin: boolean;
  refreshToken: number;
  onEdit: (rt: RequestType) => void;
  onDuplicate: (rt: RequestType) => void;
  onToggleActive: (rt: RequestType) => void;
  onDelete: (rt: RequestType) => void;
  onOpenForms?: () => void;
  onOpenRequest?: (requestId: string) => void;
}

const SLA_HEALTH_BADGE: Record<string, string> = {
  healthy: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  attention: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  critical: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  no_data: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
};

const TICKET_SLA_LABEL: Record<string, { label: string; cls: string }> = {
  on_time: { label: 'No prazo', cls: 'text-emerald-600 dark:text-emerald-400' },
  at_risk: { label: 'Em risco', cls: 'text-amber-600 dark:text-amber-400' },
  late: { label: 'Atrasada', cls: 'text-rose-600 dark:text-rose-400' },
  paused: { label: 'Pausado', cls: 'text-sky-600 dark:text-sky-400' },
};

export const RequestTypeDetailPanel: React.FC<RequestTypeDetailPanelProps> = ({
  requestType,
  isAdmin,
  refreshToken,
  onEdit,
  onDuplicate,
  onToggleActive,
  onDelete,
  onOpenForms,
  onOpenRequest,
}) => {
  const [overview, setOverview] = useState<RequestTypeOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getRequestTypeOverview(requestType.id)
      .then((data) => {
        if (!cancelled) setOverview(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.detail : 'Erro ao carregar detalhes do serviço.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [requestType.id, refreshToken]);

  const rt = overview?.request_type || requestType;
  const slaHealth = overview?.sla_health || computeSlaHealth(rt);
  const compliance = rt.sla_compliance_pct;
  const barPct = compliance !== null && compliance !== undefined ? Math.max(0, Math.min(100, compliance)) : 0;
  const barColor =
    slaHealth === 'critical'
      ? 'bg-rose-500'
      : slaHealth === 'attention'
        ? 'bg-amber-500'
        : slaHealth === 'healthy'
          ? 'bg-emerald-500'
          : 'bg-slate-400';

  return (
    <aside
      data-testid="request-type-detail-panel"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col lg:sticky lg:top-4 max-h-[calc(100vh-140px)]"
    >
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {rt.code && (
                <span className="font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
                  {rt.code}
                </span>
              )}
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                  rt.active
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                }`}
              >
                {rt.active ? 'Ativo' : 'Inativo'}
              </span>
            </div>
            <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white leading-snug">
              {rt.name}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {rt.department_name || '—'} · Prioridade padrão:{' '}
              {PRIORITY_LABELS[rt.default_priority || 'NORMAL']}
            </p>
          </div>
          <span
            className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
              SLA_HEALTH_BADGE[slaHealth]
            }`}
          >
            {SLA_HEALTH_LABELS[slaHealth]}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1">
            {rt.client_visible !== false ? (
              <>
                <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Visível ao cliente
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                Uso interno apenas
              </>
            )}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="inline-flex items-center gap-1 font-mono">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            Meta {rt.sla_days}d úteis
          </span>
        </div>

        {/* Actions */}
        {isAdmin ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onEdit(rt)}
              data-testid="rt-detail-edit-btn"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
              Editar
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(rt)}
              data-testid="rt-detail-duplicate-btn"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              Duplicar
            </button>
            <button
              type="button"
              onClick={() => onToggleActive(rt)}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
                rt.active
                  ? 'border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                  : 'border-emerald-400/50 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40'
              }`}
            >
              <Power className="w-3 h-3" />
              {rt.active ? 'Inativar' : 'Ativar'}
            </button>
            <button
              type="button"
              onClick={() => onDelete(rt)}
              className="px-2.5 py-1.5 rounded-lg border border-rose-300/60 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {(rt.total_requests || 0) > 0 ? (
                <>
                  <Archive className="w-3 h-3" />
                  Arquivar
                </>
              ) : (
                <>
                  <Trash2 className="w-3 h-3" />
                  Excluir
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-0.5">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
            Somente leitura (alterações exclusivas de Administrador)
          </div>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="p-4 space-y-5 overflow-y-auto text-xs">
        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* SLA Performance */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Desempenho de SLA
            </h3>
            <span className="font-mono text-[11px] text-slate-500">
              Tempo médio: <strong className="text-slate-900 dark:text-white">{formatAvgResolutionHours(rt.avg_resolution_hours)}</strong>
            </span>
          </div>

          <div className="flex items-baseline justify-between">
            <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white">
              {compliance !== null && compliance !== undefined ? `${compliance}%` : '—'}
              <span className="ml-1.5 text-[11px] font-sans font-normal text-slate-500">
                dentro do prazo
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {rt.total_requests || 0} total
            </span>
          </div>

          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${barPct}%` }} />
          </div>

          <div className="grid grid-cols-3 gap-2 pt-0.5 text-center">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 py-1.5 px-2">
              <div className="font-mono font-bold text-sm text-slate-900 dark:text-white">
                {rt.open_requests || 0}
              </div>
              <div className="text-[10px] text-slate-500">Abertas</div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 py-1.5 px-2">
              <div className="font-mono font-bold text-sm text-amber-600 dark:text-amber-400">
                {rt.at_risk_requests || 0}
              </div>
              <div className="text-[10px] text-slate-500">Em risco</div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 py-1.5 px-2">
              <div className="font-mono font-bold text-sm text-rose-600 dark:text-rose-400">
                {rt.late_requests || 0}
              </div>
              <div className="text-[10px] text-slate-500">Atrasadas</div>
            </div>
          </div>
        </section>

        {/* Description & Instructions */}
        {(rt.description || rt.instructions) && (
          <section className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Descrição e Orientações
            </h3>
            {rt.description && (
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{rt.description}</p>
            )}
            {rt.instructions && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 rounded-lg px-2.5 py-2">
                {rt.instructions}
              </p>
            )}
          </section>
        )}

        {/* Linked Native Form */}
        <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Formulário de Coleta Vinculado
            </h3>
            {onOpenForms && (
              <button
                type="button"
                onClick={onOpenForms}
                className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
              >
                Abrir Formulários
              </button>
            )}
          </div>
          {rt.native_form ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-white truncate">
                  {rt.native_form.title}
                </div>
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  {rt.native_form.questions_count} pergunta(s) configurada(s)
                </div>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">
              Nenhum formulário nativo vinculado a este serviço.
            </p>
          )}
        </section>

        {/* Dynamic Fields & Fill Rates */}
        <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Campos Dinâmicos ({rt.fields.length})
          </h3>
          {rt.fields.length === 0 ? (
            <p className="text-[11px] text-slate-500">Sem campos extras configurados.</p>
          ) : (
            <ul className="space-y-2">
              {(overview?.field_usage ||
                rt.fields.map((f) => ({
                  key: f.key,
                  label: f.label,
                  field_type: f.field_type,
                  required: f.required,
                  filled_count: 0,
                  total_requests: 0,
                  fill_rate_pct: 0,
                }))
              ).map((f) => (
                <li
                  key={f.key}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      {f.label}
                      {f.required && <span className="text-rose-500 ml-0.5">*</span>}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 shrink-0">
                      {FIELD_TYPE_LABELS[f.field_type]}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                    <span>{f.key}</span>
                    {f.total_requests > 0 ? (
                      <span>
                        {f.filled_count}/{f.total_requests} preench. ({f.fill_rate_pct}%)
                      </span>
                    ) : (
                      <span>Sem uso ainda</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Recent Requests */}
        <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            Solicitações Recentes ({overview?.recent_requests.length ?? 0})
          </h3>
          {loading ? (
            <p className="text-[11px] text-slate-500">Carregando histórico...</p>
          ) : !overview || overview.recent_requests.length === 0 ? (
            <p className="text-[11px] text-slate-500">Nenhuma solicitação aberta para este tipo.</p>
          ) : (
            <ul className="space-y-1.5">
              {overview.recent_requests.slice(0, 5).map((req) => {
                const slaInfo = TICKET_SLA_LABEL[req.sla_status] || TICKET_SLA_LABEL.on_time;
                return (
                  <li key={req.id}>
                    <button
                      type="button"
                      onClick={() => onOpenRequest?.(req.id)}
                      disabled={!onOpenRequest}
                      className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 transition-colors cursor-pointer disabled:cursor-default"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-white text-[11px]">
                          #{req.protocol}
                        </span>
                        <span className={`text-[10px] font-semibold ${slaInfo.cls}`}>
                          {slaInfo.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                        {req.client_name} · {REQUEST_STATUS_LABELS[req.status]}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Recent Audit Activity */}
        {overview && overview.recent_activity.length > 0 && (
          <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              Atividade Auditada
            </h3>
            <ul className="space-y-1.5">
              {overview.recent_activity.slice(0, 5).map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400"
                >
                  <span className="truncate">{formatAuditActionLabel(a.action)}</span>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0">
                    {new Date(a.created_at).toLocaleDateString('pt-BR')}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </aside>
  );
};
