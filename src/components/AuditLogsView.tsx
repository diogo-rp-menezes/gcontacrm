import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileJson,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, setAuthTokens } from '../lib/api';
import {
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABELS,
  AUDIT_SEVERITY_LABELS,
  categorizeAuditAction,
  classifyAuditSeverity,
  computeAuditDiff,
  formatAuditActionLabel,
  formatEntityTypeLabel,
} from '../lib/auditHub';
import type {
  AuditActionCategory,
  AuditLog,
  AuditLogFacets,
  AuditLogsQueryParams,
  AuditLogSummary,
  AuditSeverity,
  UserProfile,
} from '../types/crm';
import { AuditDetailPanel } from './AuditDetailPanel';

interface AuditLogsViewProps {
  currentUser: UserProfile;
  onDatabaseReseeded?: () => void;
}

const EMPTY_SUMMARY: AuditLogSummary = {
  total: 0,
  today_count: 0,
  with_changes_count: 0,
  unique_actors: 0,
  critical_count: 0,
};

const EMPTY_FACETS: AuditLogFacets = {
  actors: [],
  entity_types: [],
  actions: [],
};

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  currentUser,
  onDatabaseReseeded,
}) => {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<AuditLogSummary>(EMPTY_SUMMARY);
  const [facets, setFacets] = useState<AuditLogFacets>(EMPTY_FACETS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [resetting, setResetting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'ALL' | AuditActionCategory>('ALL');
  const [severity, setSeverity] = useState<'ALL' | AuditSeverity>('ALL');
  const [actorUserId, setActorUserId] = useState('');
  const [entityType, setEntityType] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const showFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 3200);
  };

  const queryParams = useMemo<AuditLogsQueryParams>(
    () => ({
      search: search.trim() || undefined,
      category,
      severity,
      actor_user_id: actorUserId || undefined,
      entity_type: entityType !== 'ALL' ? entityType : undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      limit: 200,
    }),
    [search, category, severity, actorUserId, entityType, dateFrom, dateTo],
  );

  const hasFilters =
    Boolean(search.trim()) ||
    category !== 'ALL' ||
    severity !== 'ALL' ||
    Boolean(actorUserId) ||
    entityType !== 'ALL' ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const loadLogs = async (params: AuditLogsQueryParams = queryParams) => {
    setLoading(true);
    try {
      const res = await api.queryAuditLogs(params);
      setLogs(res.data);
      setTotal(res.total);
      setSummary(res.summary);
      setFacets(res.facets);
      setSelectedId((prev) =>
        prev && res.data.some((item) => item.id === prev) ? prev : res.data[0]?.id || null,
      );
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : 'Erro ao carregar auditoria.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadLogs(queryParams);
    }, search ? 200 : 0);
    return () => clearTimeout(timer);
  }, [currentUser.user_id, currentUser.view_all_scope, queryParams]);

  const selectedLog = useMemo(
    () => logs.find((item) => item.id === selectedId) || null,
    [logs, selectedId],
  );

  const handleClearFilters = () => {
    setSearch('');
    setCategory('ALL');
    setSeverity('ALL');
    setActorUserId('');
    setEntityType('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const handleExport = async (format: 'csv' | 'json') => {
    setExporting(format);
    try {
      await api.exportAuditLogs(queryParams, format);
      showFeedback(`Exportação ${format.toUpperCase()} concluída e registrada na auditoria.`);
      await loadLogs(queryParams);
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : 'Falha ao exportar auditoria.');
    } finally {
      setExporting(null);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      const res = await api.resetDemoData();
      if (res.access_token && res.refresh_token) {
        setAuthTokens(res.access_token, res.refresh_token);
      }
      handleClearFilters();
      await loadLogs({});
      showFeedback('Dados de demonstração restaurados com sucesso.');
      onDatabaseReseeded?.();
    } catch {
      showFeedback('Falha ao restaurar dados de exemplo.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div data-testid="audit-logs-view" className="space-y-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Histórico e Auditoria
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Rastreabilidade de alterações, acessos e disparos com inspeção de diferenças e exportação segura.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={exporting !== null || logs.length === 0}
            onClick={() => handleExport('csv')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>{exporting === 'csv' ? 'Exportando...' : 'Exportar CSV'}</span>
          </button>

          <button
            type="button"
            disabled={exporting !== null || logs.length === 0}
            onClick={() => handleExport('json')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span>{exporting === 'json' ? 'Exportando...' : 'Exportar JSON'}</span>
          </button>

          <button
            type="button"
            onClick={() => loadLogs(queryParams)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>

          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={handleResetDemo}
              disabled={resetting}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
              <span>{resetting ? 'Restaurando...' : 'Restaurar Dados'}</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="px-3.5 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* 4-Metric KPI Strip */}
      <div
        data-testid="audit-kpi-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Eventos Encontrados
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {total}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {hasFilters ? 'no filtro atual' : 'na trilha auditada'}
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Eventos Hoje
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {summary.today_count}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              de {summary.unique_actors} responsável(is)
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Com Alterações (Diff)
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.with_changes_count}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              com detalhes antes/depois
            </span>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Eventos Críticos
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
              {summary.critical_count}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              lotes, exclusões e ajustes
            </span>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setCategory('ALL')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                category === 'ALL'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Todas
            </button>
            {AUDIT_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  category === cat
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {AUDIT_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
              <span>Limpar filtros</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2">
          <div className="lg:col-span-3 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="audit-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar ação, responsável ou ID..."
              aria-label="Buscar eventos de auditoria"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filtrar por responsável"
              value={actorUserId}
              onChange={(e) => setActorUserId(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="">Todos responsáveis</option>
              {facets.actors.map((a) => (
                <option key={a.user_id} value={a.user_id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filtrar por entidade"
              value={entityType}
              onChange={(e) => setEntityType(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">Todas entidades</option>
              {facets.entity_types.map((et) => (
                <option key={et} value={et}>
                  {formatEntityTypeLabel(et)}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filtrar por severidade"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as 'ALL' | AuditSeverity)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">Todas severidades</option>
              <option value="critical">Crítico</option>
              <option value="warning">Atenção</option>
              <option value="info">Informativo</option>
            </select>
          </div>

          <div className="lg:col-span-3 grid grid-cols-2 gap-1.5">
            <input
              type="date"
              aria-label="Data inicial"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-w-0 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] text-slate-900 dark:text-white dark:[color-scheme:dark]"
            />
            <input
              type="date"
              aria-label="Data final"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-w-0 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] text-slate-900 dark:text-white dark:[color-scheme:dark]"
            />
          </div>
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 min-w-0 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {loading && logs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Carregando eventos de auditoria...
            </div>
          ) : logs.length === 0 ? (
            <div className="p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                Nenhum evento encontrado
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {hasFilters
                  ? 'Tente ajustar ou limpar os filtros acima.'
                  : 'As operações realizadas no sistema aparecerão aqui.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table
                data-testid="audit-logs-table"
                className="w-full text-left border-collapse"
              >
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pl-4 pr-2">Evento / Ação</th>
                    <th className="py-2.5 px-2 w-32">Responsável</th>
                    <th className="py-2.5 px-2 w-28">Entidade</th>
                    <th className="py-2.5 px-2 w-20 text-center">Diff</th>
                    <th className="py-2.5 pl-2 pr-4 text-right w-32 whitespace-nowrap">
                      Data / Hora
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {logs.map((log) => {
                    const isSelected = selectedId === log.id;
                    const sev = classifyAuditSeverity(log.action);
                    const cat = categorizeAuditAction(log.action, log.entity_type);
                    const diffCount = computeAuditDiff(log.before, log.after).length;
                    const dotColor =
                      sev === 'critical'
                        ? 'bg-rose-500'
                        : sev === 'warning'
                          ? 'bg-amber-500'
                          : 'bg-emerald-500';

                    return (
                      <tr
                        key={log.id}
                        onClick={() => setSelectedId(log.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/30'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-2.5 pl-4 pr-2 align-top">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`}
                              title={AUDIT_SEVERITY_LABELS[sev]}
                            />
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {formatAuditActionLabel(log.action)}
                            </span>
                          </div>
                          <div className="mt-0.5 pl-3.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>{AUDIT_CATEGORY_LABELS[cat]}</span>
                            <span aria-hidden="true">·</span>
                            <code className="font-mono text-[10px] truncate max-w-[200px]">
                              {log.action}
                            </code>
                          </div>
                        </td>

                        <td className="py-2.5 px-2 align-top text-slate-700 dark:text-slate-200 truncate max-w-[140px]">
                          {log.actor_name}
                        </td>

                        <td className="py-2.5 px-2 align-top whitespace-nowrap">
                          <span className="text-slate-700 dark:text-slate-300 font-medium">
                            {formatEntityTypeLabel(log.entity_type)}
                          </span>
                        </td>

                        <td className="py-2.5 px-2 align-top text-center whitespace-nowrap">
                          {diffCount > 0 ? (
                            <span className="font-mono tabular-nums text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              {diffCount} alt.
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>

                        <td className="py-2.5 pl-2 pr-4 align-top text-right whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(log.created_at).toLocaleString('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="xl:col-span-4 xl:sticky xl:top-4">
          <AuditDetailPanel log={selectedLog} onCopy={showFeedback} />
        </div>
      </div>
    </div>
  );
};
