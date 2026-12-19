import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  History,
  RefreshCw,
  Search,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  ONBOARDING_STATUS_LABELS,
  filterOnboardingClients,
  type OnboardingStatusFilter,
} from '../lib/clientOnboarding';
import {
  formatDocument,
  formatIsoDateBr,
  formatMessageTimestampBr,
} from '../lib/domain';
import {
  TAX_REGIME_LABELS,
  type ClientImportBatch,
  type ClientOnboardingSummaryItem,
  type Department,
  type Me,
  type OnboardingHubSummary,
  type OnboardingStatus,
  type TaxRegime,
} from '../types/crm';
import { ClientCsvImportModal } from './ClientCsvImportModal';
import { ClientOnboardingDetailPanel } from './ClientOnboardingDetailPanel';

interface ClientsOnboardingViewProps {
  user: Me;
  departments: Department[];
  onRefreshClients: () => Promise<void>;
  onOpenClient360?: (clientId: string) => void;
  onToast: (msg: string) => void;
}

const REGIMES: TaxRegime[] = ['SIMPLES', 'PRESUMIDO', 'REAL', 'MEI', 'PF'];

const STATUS_BADGE_CLASSES: Record<OnboardingStatus, string> = {
  NOT_STARTED:
    'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700',
  IN_PROGRESS:
    'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
  COMPLETED:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
};

export const ClientsOnboardingView: React.FC<ClientsOnboardingViewProps> = ({
  user,
  departments,
  onRefreshClients,
  onOpenClient360,
  onToast,
}) => {
  const canImportCsv = user.role === 'admin' || user.is_manager;

  const [items, setItems] = useState<ClientOnboardingSummaryItem[]>([]);
  const [summary, setSummary] = useState<OnboardingHubSummary>({
    total_clients: 0,
    completed: 0,
    in_progress: 0,
    not_started: 0,
    overdue_clients: 0,
    avg_progress_pct: 0,
  });
  const [batches, setBatches] = useState<ClientImportBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] =
    useState<OnboardingStatusFilter>('ALL');
  const [regimeFilter, setRegimeFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [activeClientId, setActiveClientId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listOnboardingClients();
      setItems(res.data || []);
      setSummary(res.summary);
      if (canImportCsv) {
        try {
          const b = await api.listClientImportBatches();
          setBatches(b || []);
        } catch {
          setBatches([]);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar painel de onboarding.',
      );
    } finally {
      setLoading(false);
    }
  }, [canImportCsv]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredItems = useMemo(
    () =>
      filterOnboardingClients(items, {
        status: statusFilter,
        regime: regimeFilter,
        query: searchQuery,
      }),
    [items, statusFilter, regimeFilter, searchQuery],
  );

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Onboarding e Importação em Lote
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Padronize a entrada de novos clientes por regime tributário e importe carteiras completas via CSV.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            aria-label="Atualizar onboarding"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {canImportCsv && (
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Importar CSV
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() =>
            setStatusFilter(
              statusFilter === 'IN_PROGRESS' ? 'ALL' : 'IN_PROGRESS',
            )
          }
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'IN_PROGRESS'
              ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-400/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Em andamento</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {summary.in_progress}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {summary.overdue_clients} com atraso
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter(
              statusFilter === 'NOT_STARTED' ? 'ALL' : 'NOT_STARTED',
            )
          }
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'NOT_STARTED'
              ? 'bg-slate-100 dark:bg-slate-800 border-slate-400'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-400'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Não iniciados</span>
            <AlertTriangle className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.not_started}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              aguardando início
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter(statusFilter === 'COMPLETED' ? 'ALL' : 'COMPLETED')
          }
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'COMPLETED'
              ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-400/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Concluídos</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {summary.completed}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              de {summary.total_clients} cliente(s)
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className="text-left p-4 rounded-xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-sky-400/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Progresso médio</span>
            <TrendingUp className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.avg_progress_pct}%
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              da carteira
            </span>
          </div>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label="Filtrar onboarding por status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              ['ALL', 'Todos', summary.total_clients],
              ['IN_PROGRESS', 'Em andamento', summary.in_progress],
              ['NOT_STARTED', 'Não iniciados', summary.not_started],
              ['OVERDUE', 'Com atraso', summary.overdue_clients],
              ['COMPLETED', 'Concluídos', summary.completed],
            ] as Array<[OnboardingStatusFilter, string, number]>
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                statusFilter === key
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {label}{' '}
              <span className="font-mono tabular-nums opacity-80">
                ({count})
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
          <div className="relative flex-1 max-w-xs min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Buscar cliente no onboarding"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar cliente, CNPJ ou e-mail..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <select
            aria-label="Filtrar por regime tributário"
            value={regimeFilter}
            onChange={(e) => setRegimeFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">Todos os regimes</option>
            {REGIMES.map((r) => (
              <option key={r} value={r}>
                {TAX_REGIME_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Main List */}
      {loading ? (
        <div className="p-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
          Carregando checklists de onboarding...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <ClipboardCheck className="w-7 h-7 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Nenhum cliente encontrado
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ajuste os filtros ou importe novos clientes via CSV para iniciar automaticamente o checklist.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Cliente / Regime</span>
            <div className="hidden md:flex items-center gap-6 shrink-0">
              <span className="w-44">Progresso</span>
              <span className="w-28">Próx. prazo</span>
              <span className="w-28 text-center">Status</span>
              <span className="w-4" />
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredItems.map((item) => {
              const isNextDueOverdue =
                Boolean(item.next_due_date) &&
                item.next_due_date!.slice(0, 10) < todayIso &&
                item.onboarding_status !== 'COMPLETED';
              return (
              <div
                key={item.client_id}
                role="button"
                tabIndex={0}
                onClick={() => setActiveClientId(item.client_id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveClientId(item.client_id);
                  }
                }}
                className="px-4 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 focus:outline-none focus:bg-slate-50/90 dark:focus:bg-slate-800/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {item.trade_name || item.legal_name}
                    </span>
                    {item.overdue_steps > 0 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                        <AlertTriangle className="w-2.5 h-2.5" />
                        {item.overdue_steps} atraso(s)
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {TAX_REGIME_LABELS[item.tax_regime] || item.tax_regime}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDocument(item.document)}
                    </span>
                  </div>
                </div>

                <div className="hidden md:flex items-center gap-6 shrink-0">
                  <div className="w-44 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span>
                        {item.done_steps + item.skipped_steps}/{item.total_steps}
                      </span>
                      <span className="font-bold">{item.progress_pct}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          item.onboarding_status === 'COMPLETED'
                            ? 'bg-emerald-500'
                            : item.overdue_steps > 0
                              ? 'bg-amber-500'
                              : 'bg-emerald-600'
                        }`}
                        style={{ width: `${item.progress_pct}%` }}
                      />
                    </div>
                  </div>

                  <div
                    className={`w-28 text-xs font-mono tabular-nums ${
                      isNextDueOverdue
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {item.next_due_date
                      ? formatIsoDateBr(item.next_due_date)
                      : '—'}
                  </div>

                  <div className="w-28 flex justify-center">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${STATUS_BADGE_CLASSES[item.onboarding_status]}`}
                    >
                      {ONBOARDING_STATUS_LABELS[item.onboarding_status]}
                    </span>
                  </div>

                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Import History */}
      {canImportCsv && batches.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <History className="w-3.5 h-3.5 text-slate-500" />
            Últimas Importações CSV
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {batches.slice(0, 5).map((b) => (
              <div
                key={b.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                    {b.filename}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {b.imported_by_name}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    +{b.created_count} criado(s)
                  </span>
                  {b.skipped_count > 0 && (
                    <span>{b.skipped_count} dup.</span>
                  )}
                  {b.error_count > 0 && (
                    <span className="text-rose-500">{b.error_count} erro(s)</span>
                  )}
                  <span>{formatMessageTimestampBr(b.created_at)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Checklist Detail Slide-Over */}
      {activeClientId && (
        <ClientOnboardingDetailPanel
          clientId={activeClientId}
          departments={departments}
          onClose={() => setActiveClientId(null)}
          onUpdated={() => void loadData()}
          onOpenClient360={onOpenClient360}
          onToast={onToast}
        />
      )}

      {/* CSV Import Modal */}
      {showImportModal && (
        <ClientCsvImportModal
          onClose={() => setShowImportModal(false)}
          onImported={async () => {
            await onRefreshClients();
            await loadData();
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
};
