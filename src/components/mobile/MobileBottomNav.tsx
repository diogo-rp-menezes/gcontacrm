import React from 'react';
import { LayoutGrid, Plus } from 'lucide-react';
import {
  PushAlertsDuotoneIcon,
  QuickRequestDuotoneIcon,
  SlaRadarDuotoneIcon,
  VaultDuotoneIcon,
} from '../icons/EnterpriseIcons';

interface MobileBottomNavProps {
  isClient: boolean;
  activeView: string;
  mobileUrgentOnly: boolean;
  unreadCount: number;
  urgentCount?: number;
  onSelectQueue: () => void;
  onSelectUrgent: () => void;
  onOpenNewRequest: () => void;
  onSelectVault: () => void;
  onSelectAlerts: () => void;
  onOpenMenu: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  isClient,
  activeView,
  mobileUrgentOnly,
  unreadCount,
  urgentCount = 0,
  onSelectQueue,
  onSelectUrgent,
  onOpenNewRequest,
  onSelectVault,
  onSelectAlerts,
  onOpenMenu,
}) => {
  const renderBadge = (count: number, tone: 'amber' | 'rose' = 'amber') => {
    if (count <= 0) return null;
    const label = count > 99 ? '99+' : String(count);
    return (
      <span
        className={`absolute -top-1 -right-2 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center shadow-xs ${
          tone === 'rose'
            ? 'bg-rose-600 text-white'
            : 'bg-[#D97706] text-white'
        }`}
      >
        {label}
      </span>
    );
  };

  if (isClient) {
    const queueActive = activeView === 'reqs';
    const vaultActive = activeView === 'docs';
    const alertsActive = activeView === 'not';

    return (
      <nav
        aria-label="Navegação principal mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-2 pt-1.5 pb-safe flex items-center justify-around shadow-lg"
      >
        <button
          type="button"
          onClick={onSelectQueue}
          className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
            queueActive
              ? 'text-[#D97706] font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <QuickRequestDuotoneIcon className="w-5 h-5" />
          <span className="text-[11px] leading-tight">Solicitações</span>
        </button>

        <button
          type="button"
          onClick={onOpenNewRequest}
          className="min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[#D97706] font-bold"
        >
          <span className="w-8 h-8 rounded-full bg-[#D97706] text-white flex items-center justify-center shadow-sm">
            <Plus className="w-4 h-4" />
          </span>
          <span className="text-[11px] leading-tight">Nova</span>
        </button>

        <button
          type="button"
          onClick={onSelectVault}
          className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
            vaultActive
              ? 'text-[#D97706] font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <VaultDuotoneIcon className="w-5 h-5" />
          <span className="text-[11px] leading-tight">Cofre</span>
        </button>

        <button
          type="button"
          onClick={onSelectAlerts}
          className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
            alertsActive
              ? 'text-[#D97706] font-bold'
              : 'text-slate-500 dark:text-slate-400 font-medium'
          }`}
        >
          <span className="relative">
            <PushAlertsDuotoneIcon className="w-5 h-5" />
            {renderBadge(unreadCount)}
          </span>
          <span className="text-[11px] leading-tight">Alertas</span>
        </button>
      </nav>
    );
  }

  const queueActive = activeView === 'reqs' && !mobileUrgentOnly;
  const urgentActive = activeView === 'reqs' && mobileUrgentOnly;
  const alertsActive = activeView === 'not';
  const menuActive = activeView !== 'reqs' && activeView !== 'not';

  return (
    <nav
      aria-label="Navegação principal mobile"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-2 pt-1.5 pb-safe flex items-center justify-around shadow-lg"
    >
      <button
        type="button"
        onClick={onSelectQueue}
        className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
          queueActive
            ? 'text-[#D97706] font-bold'
            : 'text-slate-500 dark:text-slate-400 font-medium'
        }`}
      >
        <QuickRequestDuotoneIcon className="w-5 h-5" />
        <span className="text-[11px] leading-tight">Fila</span>
      </button>

      <button
        type="button"
        onClick={onSelectUrgent}
        className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
          urgentActive
            ? 'text-[#D97706] font-bold'
            : 'text-slate-500 dark:text-slate-400 font-medium'
        }`}
      >
        <span className="relative">
          <SlaRadarDuotoneIcon className="w-5 h-5" />
          {renderBadge(urgentCount, 'rose')}
        </span>
        <span className="text-[11px] leading-tight">Urgentes</span>
      </button>

      <button
        type="button"
        onClick={onSelectAlerts}
        className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
          alertsActive
            ? 'text-[#D97706] font-bold'
            : 'text-slate-500 dark:text-slate-400 font-medium'
        }`}
      >
        <span className="relative">
          <PushAlertsDuotoneIcon className="w-5 h-5" />
          {renderBadge(unreadCount)}
        </span>
        <span className="text-[11px] leading-tight">Alertas</span>
      </button>

      <button
        type="button"
        onClick={onOpenMenu}
        className={`min-h-[48px] min-w-[68px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition-colors ${
          menuActive
            ? 'text-[#D97706] font-bold'
            : 'text-slate-500 dark:text-slate-400 font-medium'
        }`}
      >
        <LayoutGrid className="w-5 h-5" />
        <span className="text-[11px] leading-tight">Menu</span>
      </button>
    </nav>
  );
};
