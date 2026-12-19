import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  pushNotificationManager,
  type PushManagerState,
} from '../lib/pushManager';
import type { PushPreferences } from '../lib/pushLogic';

interface PushNotificationsPanelProps {
  compact?: boolean;
  onToast: (msg: string) => void;
  onTestCreated?: () => void;
}

export const PushNotificationsPanel: React.FC<PushNotificationsPanelProps> = ({
  compact = false,
  onToast,
  onTestCreated,
}) => {
  const [pushState, setPushState] = useState<PushManagerState>(() =>
    pushNotificationManager.getState(),
  );

  useEffect(() => {
    return pushNotificationManager.subscribeState(setPushState);
  }, []);

  const { preferences, permission, workerRunning, busy } = pushState;

  const handleEnable = async () => {
    const result = await pushNotificationManager.enablePush();
    onToast(result.message);
  };

  const handleDisable = async () => {
    await pushNotificationManager.disablePush();
    onToast('Notificações push em segundo plano desativadas.');
  };

  const handleTogglePref = async (key: keyof PushPreferences, value: boolean | number | string) => {
    try {
      await pushNotificationManager.updatePreferences({ [key]: value });
      onToast('Preferências de notificação push atualizadas.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao atualizar preferências');
    }
  };

  const handleTest = async () => {
    try {
      const created = await pushNotificationManager.sendTestNotification();
      onTestCreated?.();
      if (permission === 'granted') {
        onToast(`Notificação push enviada: ${created.title}`);
      } else {
        onToast(
          `Notificação registrada (${created.title}). Clique em "Ativar Notificações Push" para receber alertas fora da aba.`,
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao disparar notificação de teste');
    }
  };

  const statusBadge =
    !preferences.push_enabled
      ? {
          label: 'Desativado',
          cls: 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
          icon: <BellOff className="w-3.5 h-3.5" />,
        }
      : permission === 'denied'
        ? {
            label: 'Bloqueado no navegador',
            cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
            icon: <ShieldAlert className="w-3.5 h-3.5" />,
          }
        : permission === 'granted' && workerRunning
          ? {
              label: 'Ativo em 2º plano',
              cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
              icon: <CheckCircle2 className="w-3.5 h-3.5" />,
            }
          : {
              label: 'Permissão pendente',
              cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
              icon: <BellRing className="w-3.5 h-3.5" />,
            };

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${
        compact ? 'p-4 space-y-4' : 'p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Notificações Push em Segundo Plano (Web Worker)
            </h2>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${statusBadge.cls}`}
            >
              {statusBadge.icon}
              {statusBadge.label}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitora novas solicitações em uma thread dedicada do navegador para exibir avisos
            instantâneos mesmo com a aba minimizada ou em segundo plano.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {preferences.push_enabled && permission === 'granted' ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleDisable}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <BellOff className="w-3.5 h-3.5" />
              Desativar Push
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleEnable}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              Ativar Notificações Push
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleTest}
            className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Testar Notificação
          </button>
        </div>
      </div>

      {/* Preferences Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Novas solicitações atribuídas ou do departamento
          </span>
          <input
            type="checkbox"
            checked={preferences.notify_new_requests}
            disabled={busy}
            onChange={(e) => handleTogglePref('notify_new_requests', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Novas mensagens no chat das solicitações
          </span>
          <input
            type="checkbox"
            checked={preferences.notify_messages}
            disabled={busy}
            onChange={(e) => handleTogglePref('notify_messages', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Lembretes de prazos, SLA e tarefas fiscais
          </span>
          <input
            type="checkbox"
            checked={preferences.notify_deadlines}
            disabled={busy}
            onChange={(e) => handleTogglePref('notify_deadlines', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Documentos enviados, aprovados ou rejeitados
          </span>
          <input
            type="checkbox"
            checked={preferences.notify_documents}
            disabled={busy}
            onChange={(e) => handleTogglePref('notify_documents', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Alertas de equipe, CRC e redistribuições
          </span>
          <input
            type="checkbox"
            checked={preferences.notify_team}
            disabled={busy}
            onChange={(e) => handleTogglePref('notify_team', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Exibir alertas flutuantes (toast) no app
          </span>
          <input
            type="checkbox"
            checked={preferences.in_app_toast_enabled}
            disabled={busy}
            onChange={(e) => handleTogglePref('in_app_toast_enabled', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <label className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Disparar somente com a aba em segundo plano
          </span>
          <input
            type="checkbox"
            checked={preferences.background_only}
            disabled={busy}
            onChange={(e) => handleTogglePref('background_only', e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
          />
        </label>

        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex flex-col gap-2">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Horário de silêncio (não perturbe)
            </span>
            <input
              type="checkbox"
              checked={preferences.quiet_hours_enabled}
              disabled={busy}
              onChange={(e) => handleTogglePref('quiet_hours_enabled', e.target.checked)}
              className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
            />
          </label>
          {preferences.quiet_hours_enabled && (
            <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <span>De</span>
              <input
                type="time"
                aria-label="Início do horário de silêncio"
                value={preferences.quiet_hours_start}
                disabled={busy}
                onChange={(e) => handleTogglePref('quiet_hours_start', e.target.value)}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
              />
              <span>até</span>
              <input
                type="time"
                aria-label="Fim do horário de silêncio"
                value={preferences.quiet_hours_end}
                disabled={busy}
                onChange={(e) => handleTogglePref('quiet_hours_end', e.target.value)}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
              />
            </div>
          )}
        </div>
      </div>

      {/* Background Check Interval Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-emerald-500" />
          {preferences.push_enabled
            ? workerRunning
              ? 'Verificação automática em segundo plano ativa.'
              : 'Ative as permissões do navegador para receber alertas fora da aba.'
            : 'Verificação em segundo plano pausada.'}
        </span>

        <label className="inline-flex items-center gap-2 font-medium text-slate-600 dark:text-slate-300">
          <span>Frequência de verificação:</span>
          <select
            aria-label="Intervalo de verificação do Web Worker"
            value={preferences.poll_interval_sec}
            disabled={busy}
            onChange={(e) => handleTogglePref('poll_interval_sec', Number(e.target.value))}
            className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-100"
          >
            <option value={5}>A cada 5s</option>
            <option value={15}>A cada 15s</option>
            <option value={30}>A cada 30s</option>
            <option value={60}>A cada 60s</option>
          </select>
        </label>
      </div>
    </div>
  );
};
