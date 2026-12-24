import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Mail,
  Paperclip,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { MonthlyCalendarGrid } from '../lib/fiscalSchedule';
import type { Obligation } from '../types/crm';

interface FiscalMonthCalendarProps {
  grid: MonthlyCalendarGrid;
  selectedDateIso: string | null;
  isClient: boolean;
  selectedIds: Set<string>;
  busyObligationId: string | null;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onSelectDate: (dateIso: string) => void;
  onToggleSelect: (id: string) => void;
  onToggleSelectGroup: (ids: string[]) => void;
  onStatusChange: (ob: Obligation, status: 'pending' | 'done') => void;
  onSendReminder: (ob: Obligation) => void;
  onExecute?: (ob: Obligation) => void;
}

const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatDateBr(iso: string): string {
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export const FiscalMonthCalendar: React.FC<FiscalMonthCalendarProps> = ({
  grid,
  selectedDateIso,
  isClient,
  selectedIds,
  busyObligationId,
  onPrevMonth,
  onNextMonth,
  onSelectDate,
  onToggleSelect,
  onToggleSelectGroup,
  onStatusChange,
  onSendReminder,
  onExecute,
}) => {
  const activeDay =
    grid.days.find((d) => d.dateIso === selectedDateIso) ||
    grid.days.find((d) => d.inMonth && d.obligations.length > 0) ||
    null;

  const activeDayIds = activeDay ? activeDay.obligations.map((o) => o.id) : [];
  const allDaySelected =
    activeDayIds.length > 0 && activeDayIds.every((id) => selectedIds.has(id));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Monthly 7-Column Calendar Grid */}
      <div
        data-testid="fiscal-month-calendar"
        className="xl:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPrevMonth}
              aria-label="Mês anterior"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white min-w-[155px] text-center">
              {grid.monthLabel}
            </h2>
            <button
              type="button"
              onClick={onNextMonth}
              aria-label="Próximo mês"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {grid.totalInMonth} vencimento(s) no mês
          </div>
        </div>

        {/* Weekday Headers */}
        <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          {WEEKDAY_LABELS.map((dayName) => (
            <div
              key={dayName}
              className="py-2 px-2 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400"
            >
              {dayName}
            </div>
          ))}
        </div>

        {/* Calendar Cells */}
        <div className="grid grid-cols-7 divide-x divide-y divide-slate-200/80 dark:divide-slate-800">
          {grid.days.map((day) => {
            const isSelected = activeDay?.dateIso === day.dateIso;
            const hasObligations = day.obligations.length > 0;
            return (
              <button
                key={day.dateIso}
                type="button"
                data-testid={`calendar-day-${day.dateIso}`}
                onClick={() => onSelectDate(day.dateIso)}
                className={`min-h-[96px] p-2 text-left flex flex-col gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${
                  !day.inMonth
                    ? 'bg-slate-50/70 dark:bg-slate-950/50 text-slate-400 dark:text-slate-600'
                    : isSelected
                      ? 'bg-emerald-500/8 dark:bg-emerald-500/12 ring-2 ring-inset ring-emerald-500/60'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <span
                    className={`text-xs font-mono tabular-nums font-bold ${
                      day.isToday
                        ? 'text-emerald-700 dark:text-emerald-400 underline underline-offset-4'
                        : day.inMonth
                          ? 'text-slate-800 dark:text-slate-200'
                          : 'text-slate-400 dark:text-slate-600'
                    }`}
                  >
                    {day.dayNumber}
                  </span>
                  {hasObligations && (
                    <span
                      className={`text-[10px] font-mono tabular-nums font-bold ${
                        day.lateCount > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : day.dueSoonCount > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {day.obligations.length}
                    </span>
                  )}
                </div>

                {hasObligations && (
                  <div className="space-y-1 w-full">
                    {day.obligations.slice(0, 2).map((ob) => {
                      const itemStyle =
                        ob.status === 'done'
                          ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                          : ob.status === 'late'
                            ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                            : 'bg-amber-500/12 text-amber-800 dark:text-amber-300';
                      return (
                        <div
                          key={ob.id}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium truncate ${itemStyle}`}
                        >
                          <span className="font-mono font-bold">{ob.code}</span>{' '}
                          <span className="opacity-85">{ob.client_name}</span>
                        </div>
                      );
                    })}
                    {day.obligations.length > 2 && (
                      <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 px-1">
                        +{day.obligations.length - 2} mais
                      </div>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Detail Panel */}
      <div
        data-testid="calendar-day-detail"
        className="xl:col-span-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              {activeDay ? `Vencimentos em ${formatDateBr(activeDay.dateIso)}` : 'Selecione um dia'}
            </h3>
            <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
              {activeDay ? `${activeDay.obligations.length} obrigação(ões)` : 'Nenhum dia com vencimentos'}
            </p>
          </div>
          {!isClient && activeDay && activeDay.obligations.length > 0 && (
            <button
              type="button"
              onClick={() => onToggleSelectGroup(activeDayIds)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              {allDaySelected ? 'Desmarcar dia' : 'Selecionar dia'}
            </button>
          )}
        </div>

        {!activeDay || activeDay.obligations.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhum vencimento fiscal programado para esta data com os filtros atuais.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
            {activeDay.obligations.map((ob) => {
              const isSelected = selectedIds.has(ob.id);
              const isBusy = busyObligationId === ob.id;
              return (
                <div key={ob.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    {!isClient && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelect(ob.id)}
                        aria-label={`Selecionar ${ob.code} de ${ob.client_name}`}
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-emerald-600 cursor-pointer shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white truncate">
                          {ob.code}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap ${
                            ob.status === 'done'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : ob.status === 'late'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {ob.status === 'done' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : ob.status === 'late' ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : (
                            <Clock className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {ob.status === 'done'
                              ? 'Entregue'
                              : ob.status === 'late'
                                ? 'Em Atraso'
                                : 'Pendente'}
                          </span>
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mt-0.5 truncate">
                        {ob.client_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {ob.name}
                      </div>
                    </div>
                  </div>

                  {!isClient && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-6">
                      {onExecute && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onExecute(ob)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                            ob.published_to_client_at
                              ? 'border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                              : ob.delivery_mode === 'client_tax' || ob.delivery_mode === 'client_doc'
                                ? 'bg-amber-600 hover:bg-amber-500 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          {ob.published_to_client_at ? (
                            <RefreshCw className="w-3 h-3" />
                          ) : ob.delivery_mode === 'client_tax' || ob.delivery_mode === 'client_doc' ? (
                            <Paperclip className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          <span>
                            {ob.published_to_client_at
                              ? 'Retificar'
                              : ob.delivery_mode === 'client_tax' || ob.delivery_mode === 'client_doc'
                                ? 'Anexar & Enviar'
                                : 'Executar / Baixar'}
                          </span>
                        </button>
                      )}
                      {ob.status !== 'done' ? (
                        <>
                          {!onExecute && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onStatusChange(ob, 'done')}
                              className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Baixar</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onSendReminder(ob)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <Mail className="w-3 h-3 text-amber-600" />
                            <span>Lembrete</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onStatusChange(ob, 'pending')}
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reabrir</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
