import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import {
  buildCalendarMonthCells,
  formatCalendarDateBr,
  getTodayIsoLocal,
  groupItemsByCalendarDate,
  pickInitialCalendarDate,
  type CalendarDotTone,
} from '../lib/calendarGrouping';

export interface CalendarLegendItem {
  tone: CalendarDotTone;
  label: string;
}

interface InteractiveItemsCalendarProps<T> {
  items: T[];
  getDate: (item: T) => string | null | undefined;
  getTone: (item: T) => CalendarDotTone;
  getKey: (item: T) => string;
  renderItem: (item: T) => React.ReactNode;
  emptyDayMessage?: string;
  undatedLabel?: string;
  legend?: CalendarLegendItem[];
}

const DOT_CLASS: Record<CalendarDotTone, string> = {
  error: 'bg-rose-500',
  warning: 'bg-amber-500',
  primary: 'bg-indigo-500',
  success: 'bg-emerald-500',
};

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function InteractiveItemsCalendar<T>({
  items,
  getDate,
  getTone,
  getKey,
  renderItem,
  emptyDayMessage = 'Nenhum item nesta data. Clique em outro dia destacado no calendário ou alterne para Lista.',
  undatedLabel = 'Sem data definida',
  legend = [
    { tone: 'error', label: 'Em atraso / Crítico' },
    { tone: 'warning', label: 'Aguardando / Atenção' },
    { tone: 'primary', label: 'Reunião / Mensagem' },
    { tone: 'success', label: 'No prazo / Validado' },
  ],
}: InteractiveItemsCalendarProps<T>) {
  const todayIso = useMemo(() => getTodayIsoLocal(), []);
  const nowDate = useMemo(() => new Date(), []);

  const [year, setYear] = useState<number>(nowDate.getFullYear());
  const [month, setMonth] = useState<number>(nowDate.getMonth());
  const [selectedKey, setSelectedKey] = useState<string>(todayIso);

  const { byDate, undated } = useMemo(
    () => groupItemsByCalendarDate(items, getDate),
    [items, getDate],
  );

  // On first load with items, auto-focus a meaningful date if current selection has nothing
  const [hasAutoSelected, setHasAutoSelected] = useState(false);
  useEffect(() => {
    if (hasAutoSelected || items.length === 0) return;
    const best = pickInitialCalendarDate(byDate, todayIso, year, month);
    setSelectedKey(best);
    setHasAutoSelected(true);
  }, [byDate, hasAutoSelected, items.length, month, todayIso, year]);

  const cells = useMemo(() => buildCalendarMonthCells(year, month), [year, month]);

  const monthLabel = useMemo(
    () =>
      new Date(year, month, 1).toLocaleDateString('pt-BR', {
        month: 'long',
        year: 'numeric',
      }),
    [year, month],
  );

  const goPrevMonth = () => {
    if (month === 0) {
      setMonth(11);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (month === 11) {
      setMonth(0);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    const d = new Date();
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelectedKey(todayIso);
  };

  const selectedItems = selectedKey === '__UNDATED__' ? undated : byDate[selectedKey] || [];
  const selectedTitle =
    selectedKey === '__UNDATED__'
      ? undatedLabel
      : `${formatCalendarDateBr(selectedKey)}${selectedKey === todayIso ? ' • Hoje' : ''}`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left: Monthly Calendar Grid (8 cols on lg) */}
      <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 sm:p-4 space-y-3">
        {/* Month Navigation + Undated Chip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={goPrevMonth}
              aria-label="Mês anterior"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-bold text-slate-900 dark:text-white capitalize min-w-[148px] text-center">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={goNextMonth}
              aria-label="Próximo mês"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {undated.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedKey('__UNDATED__')}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                  selectedKey === '__UNDATED__'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                }`}
              >
                {undatedLabel} ({undated.length})
              </button>
            )}
            <button
              type="button"
              onClick={goToday}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
            >
              Hoje
            </button>
          </div>
        </div>

        {/* Weekday Headers */}
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="py-1">
              {wd}
            </div>
          ))}
        </div>

        {/* Day Cells */}
        <div className="grid grid-cols-7 gap-1.5">
          {cells.map((cell, idx) => {
            if (!cell) {
              return <div key={`blank-${idx}`} className="min-h-[64px] rounded-xl" />;
            }
            const dayItems = byDate[cell.iso] || [];
            const isToday = cell.iso === todayIso;
            const isSelected = cell.iso === selectedKey;

            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => setSelectedKey(cell.iso)}
                className={`min-h-[64px] p-1.5 rounded-xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                  isSelected
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/35 ring-2 ring-emerald-500/25'
                    : dayItems.length > 0
                      ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-400 dark:hover:border-emerald-600'
                      : 'border-transparent bg-white/50 dark:bg-slate-900/40 hover:border-slate-200 dark:hover:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span
                    className={`text-xs font-mono font-bold tabular-nums ${
                      isToday
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {isToday && (
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hidden sm:inline">
                      Hoje
                    </span>
                  )}
                </div>

                {dayItems.length > 0 ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1 flex-wrap">
                      {dayItems.slice(0, 4).map((it) => (
                        <span
                          key={getKey(it)}
                          className={`w-2 h-2 rounded-full ${DOT_CLASS[getTone(it)]}`}
                        />
                      ))}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 truncate">
                      {dayItems.length} {dayItems.length === 1 ? 'item' : 'itens'}
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-300 dark:text-slate-700 select-none">
                    —
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2.5 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
          {legend.map((entry) => (
            <span key={entry.label} className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${DOT_CLASS[entry.tone]}`} />
              <span>{entry.label}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Right: Selected Day Details Panel (4 cols on lg) */}
      <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Itens da data selecionada</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5 truncate">
              {selectedTitle}
            </h3>
          </div>
          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0 tabular-nums">
            {selectedItems.length} {selectedItems.length === 1 ? 'item' : 'itens'}
          </span>
        </div>

        {selectedItems.length === 0 ? (
          <div className="py-8 px-4 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 space-y-1.5">
            <Inbox className="w-6 h-6 text-slate-400 mx-auto" />
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Sem registros neste dia
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{emptyDayMessage}</p>
          </div>
        ) : (
          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-0.5">
            {selectedItems.map((item) => (
              <React.Fragment key={getKey(item)}>{renderItem(item)}</React.Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
