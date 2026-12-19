import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  History,
  KeyRound,
  Layers,
  LogOut,
  Monitor,
  MonitorSmartphone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  filterSecurityHistory,
  formatRevokedReasonLabel,
  formatSessionRelativeTime,
  SECURITY_HISTORY_CATEGORY_LABELS,
} from '../lib/securitySessions';
import type {
  SecurityHistoryCategory,
  SecuritySessionsResponse,
  UserSession,
} from '../types/crm';

interface SecuritySessionsPanelProps {
  onToast: (msg: string) => void;
  onOpen2faTab?: () => void;
}

function DeviceIcon({
  type,
  className = 'w-5 h-5',
}: {
  type: UserSession['device_type'];
  className?: string;
}) {
  if (type === 'mobile') return <Smartphone className={className} />;
  if (type === 'tablet') return <Tablet className={className} />;
  return <Monitor className={className} />;
}

function formatDateTimePt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SecuritySessionsPanel: React.FC<SecuritySessionsPanelProps> = ({
  onToast,
  onOpen2faTab,
}) => {
  const [data, setData] = useState<SecuritySessionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [subView, setSubView] = useState<'sessions' | 'history'>('sessions');
  const [historyCategory, setHistoryCategory] = useState<'ALL' | SecurityHistoryCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getMySecuritySessions();
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao carregar sessões ativas');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const otherSessionsCount = useMemo(
    () => (data?.sessions || []).filter((s) => !s.is_current).length,
    [data],
  );

  const switchSubView = (next: 'sessions' | 'history') => {
    setSubView(next);
    setConfirmRevokeId(null);
    setConfirmRevokeOthers(false);
  };

  const filteredHistory = useMemo(
    () => filterSecurityHistory(data?.history || [], historyCategory, searchQuery),
    [data, historyCategory, searchQuery],
  );

  const handleRevokeOne = async (session: UserSession) => {
    setRevokingId(session.id);
    try {
      await api.revokeMySession(session.id);
      setConfirmRevokeId(null);
      onToast(`Sessão "${session.device_label}" encerrada com sucesso.`);
      await loadSessions();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao encerrar sessão.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setRevokingOthers(true);
    try {
      const res = await api.revokeOtherSessions();
      setConfirmRevokeOthers(false);
      onToast(
        res.revoked_count > 0
          ? `${res.revoked_count} outra(s) sessão(ões) encerrada(s). Este dispositivo permanece conectado.`
          : 'Nenhuma outra sessão ativa encontrada.',
      );
      await loadSessions();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao encerrar outras sessões.');
    } finally {
      setRevokingOthers(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
        Carregando sessões ativas e histórico de acessos...
      </div>
    );
  }

  if (errorMsg && !data) {
    return (
      <div className="p-6 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-center space-y-3">
        <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{errorMsg}</p>
        <button
          type="button"
          onClick={loadSessions}
          className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  const summary = data!.summary;

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => switchSubView('sessions')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
            subView === 'sessions'
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500/50'
              : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wide">Sessões ativas</span>
            <MonitorSmartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {summary.active_sessions}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {otherSessionsCount === 0
              ? 'Apenas este acesso'
              : otherSessionsCount === 1
                ? '1 em outro dispositivo'
                : `${otherSessionsCount} em outros dispositivos`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchSubView('sessions')}
          className="text-left p-3.5 rounded-xl border bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wide">Dispositivos</span>
            <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {summary.unique_devices}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary.revoked_sessions_30d === 1
              ? '1 revogada em 30d'
              : `${summary.revoked_sessions_30d} revogadas em 30d`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpen2faTab?.()}
          className="text-left p-3.5 rounded-xl border bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wide">Proteção 2FA</span>
            {summary.totp_enabled ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold ${
              summary.totp_enabled
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {summary.totp_enabled ? 'Ativo' : 'Pendente'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Clique para gerenciar chave
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchSubView('history')}
          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
            subView === 'history'
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500/50'
              : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wide">Acessos (7d)</span>
            <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {summary.logins_7d}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary.security_events_7d === 1
              ? '1 evento registrado'
              : `${summary.security_events_7d} eventos registrados`}
          </div>
        </button>
      </div>

      {/* Section Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-0.5">
          <button
            type="button"
            onClick={() => switchSubView('sessions')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              subView === 'sessions'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Sessões ativas ({summary.active_sessions})
          </button>
          <button
            type="button"
            onClick={() => switchSubView('history')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              subView === 'history'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Histórico de acessos ({data!.history.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadSessions}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>

          {subView === 'sessions' && otherSessionsCount > 0 && (
            <button
              type="button"
              onClick={() => setConfirmRevokeOthers(true)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Encerrar outras sessões
            </button>
          )}
        </div>
      </div>

      {/* Inline Bulk Revoke Confirmation */}
      {subView === 'sessions' && confirmRevokeOthers && (
        <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {otherSessionsCount === 1
                  ? 'Desconectar 1 outro dispositivo?'
                  : `Desconectar ${otherSessionsCount} outros dispositivos?`}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Todos os demais acessos serão invalidados imediatamente. Esta sessão atual permanecerá conectada.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmRevokeOthers(false)}
              disabled={revokingOthers}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleRevokeOthers}
              disabled={revokingOthers}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {revokingOthers ? 'Encerrando...' : 'Confirmar encerramento'}
            </button>
          </div>
        </div>
      )}

      {subView === 'sessions' ? (
        <div className="space-y-5">
          {/* Active Sessions List */}
          <div className="space-y-2.5">
            {data!.sessions.map((session) => {
              const isConfirming = confirmRevokeId === session.id;
              return (
                <div
                  key={session.id}
                  className={`p-4 rounded-xl border transition-colors ${
                    session.is_current
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-500/40'
                      : 'bg-white dark:bg-slate-900/80 border-slate-200 dark:border-slate-700/80'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border ${
                          session.is_current
                            ? 'bg-emerald-100 dark:bg-emerald-900/50 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <DeviceIcon type={session.device_type} className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {session.device_label}
                          </span>
                          {session.is_current && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                              Sessão atual
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono">{session.ip_masked}</span>
                          <span>
                            Ativa{' '}
                            {formatSessionRelativeTime(session.last_active_at).replace(
                              /^Agora/,
                              'agora',
                            )}
                          </span>
                          <span>Início: {formatDateTimePt(session.created_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-2 sm:self-center">
                      {session.is_current ? (
                        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 px-2.5 py-1">
                          Este dispositivo
                        </span>
                      ) : isConfirming ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(null)}
                            disabled={revokingId === session.id}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevokeOne(session)}
                            disabled={revokingId === session.id}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            {revokingId === session.id ? 'Encerrando...' : 'Confirmar'}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(session.id)}
                          className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Encerrar
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {data!.sessions.length === 0 && (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                Nenhuma sessão ativa registrada.
              </div>
            )}
          </div>

          {/* Recently Revoked Sessions */}
          {data!.revoked_sessions.length > 0 && (
            <div className="pt-2 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Encerradas recentemente
              </h3>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden bg-slate-50/70 dark:bg-slate-900/40">
                {data!.revoked_sessions.slice(0, 5).map((session) => (
                  <div
                    key={session.id}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <DeviceIcon
                        type={session.device_type}
                        className="w-4 h-4 text-slate-400 shrink-0"
                      />
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {session.device_label}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {session.ip_masked}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-600 dark:text-slate-300">
                        {formatRevokedReasonLabel(session.revoked_reason)}
                      </span>
                      <span>
                        {formatDateTimePt(session.revoked_at || session.last_active_at)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* History Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'login', 'session', 'credential'] as const).map((cat) => {
                const label =
                  cat === 'ALL' ? 'Todos' : SECURITY_HISTORY_CATEGORY_LABELS[cat];
                const active = historyCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setHistoryCategory(cat)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar evento, dispositivo ou IP..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400"
              />
            </div>
          </div>

          {/* History Rows */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden bg-white dark:bg-slate-900/60">
            {filteredHistory.map((ev) => (
              <div
                key={ev.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      ev.category === 'login'
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : ev.category === 'session'
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                    }`}
                  >
                    {ev.category === 'login' ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : ev.category === 'session' ? (
                      <LogOut className="w-4 h-4" />
                    ) : (
                      <KeyRound className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {ev.label}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{ev.device_label}</span>
                      <span className="font-mono">{ev.ip_masked}</span>
                      <span>{SECURITY_HISTORY_CATEGORY_LABELS[ev.category]}</span>
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 sm:text-right shrink-0">
                  <div className="font-semibold text-slate-700 dark:text-slate-300">
                    {formatSessionRelativeTime(ev.created_at)}
                  </div>
                  <div>{formatDateTimePt(ev.created_at)}</div>
                </div>
              </div>
            ))}

            {filteredHistory.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum evento encontrado para os filtros aplicados.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
