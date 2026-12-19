import type {
  BulkObligationsResult,
  Obligation,
  TaxCalendarScope,
} from '../types/crm';

export type FiscalViewMode = 'matrix' | 'calendar' | 'list';
export type FiscalStatusFilter = 'ALL' | 'late' | 'due_soon' | 'pending' | 'done';

export interface CompetenceOption {
  value: string; // YYYY-MM
  label: string; // e.g. "Dez/2026 (12/2026)"
}

export interface FiscalCompetenceSummary {
  total: number;
  done: number;
  late: number;
  due_soon: number;
  pending: number;
  open_total: number;
  completion_pct: number;
  clients_total: number;
  clients_with_late: number;
}

export interface ObligationMatrixColumn {
  code: string;
  name: string;
  scope: TaxCalendarScope;
  earliest_due_date: string;
  due_day_label: string;
  total: number;
  done: number;
  late: number;
}

export interface ObligationMatrixRow {
  client_id: string;
  client_name: string;
  client_regime: string;
  total: number;
  done: number;
  late: number;
  due_soon: number;
  cells: Record<string, Obligation | null>;
}

export interface ObligationMatrixModel {
  columns: ObligationMatrixColumn[];
  rows: ObligationMatrixRow[];
}

export interface CalendarDayCell {
  dateIso: string; // YYYY-MM-DD
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  obligations: Obligation[];
  lateCount: number;
  dueSoonCount: number;
  doneCount: number;
}

export interface MonthlyCalendarGrid {
  year: number;
  month: number; // 1-12
  monthKey: string; // YYYY-MM
  monthLabel: string;
  days: CalendarDayCell[];
  totalInMonth: number;
}

const PT_MONTHS_SHORT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

const PT_MONTHS_FULL = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export function getCurrentCompetence(referenceDate = new Date()): string {
  const year = referenceDate.getFullYear();
  const month = String(referenceDate.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function getCompetenceOptions(
  referenceDate = new Date(),
  monthsBack = 2,
  monthsForward = 3,
): CompetenceOption[] {
  const baseYear = referenceDate.getFullYear();
  const baseMonth = referenceDate.getMonth(); // 0-based
  const options: CompetenceOption[] = [];

  for (let offset = -monthsBack; offset <= monthsForward; offset++) {
    const d = new Date(baseYear, baseMonth + offset, 1);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const mPad = String(m).padStart(2, '0');
    options.push({
      value: `${y}-${mPad}`,
      label: `Competência ${mPad}/${y} (${PT_MONTHS_SHORT[m - 1]})`,
    });
  }
  return options;
}

export function daysDiffIso(targetIso: string, referenceIso: string): number {
  const t = Date.parse(`${targetIso.slice(0, 10)}T00:00:00Z`);
  const r = Date.parse(`${referenceIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t) || !Number.isFinite(r)) return 0;
  return Math.round((t - r) / 86400000);
}

export function isObligationDueSoon(
  obligation: Obligation,
  todayIso: string,
  windowDays = 7,
): boolean {
  if (obligation.status !== 'pending') return false;
  const diff = daysDiffIso(obligation.due_date, todayIso);
  return diff >= 0 && diff <= windowDays;
}

export function summarizeFiscalCompetence(
  obligations: Obligation[],
  todayIso: string,
): FiscalCompetenceSummary {
  let done = 0;
  let late = 0;
  let dueSoon = 0;
  let pending = 0;
  const clientIds = new Set<string>();
  const lateClientIds = new Set<string>();

  for (const ob of obligations) {
    clientIds.add(ob.client_id);
    if (ob.status === 'done') {
      done += 1;
    } else if (ob.status === 'late') {
      late += 1;
      lateClientIds.add(ob.client_id);
    } else {
      pending += 1;
      if (isObligationDueSoon(ob, todayIso, 7)) {
        dueSoon += 1;
      }
    }
  }

  const total = obligations.length;
  const openTotal = late + pending;
  const completionPct = total > 0 ? Math.round((done / total) * 100) : 0;

  return {
    total,
    done,
    late,
    due_soon: dueSoon,
    pending,
    open_total: openTotal,
    completion_pct: completionPct,
    clients_total: clientIds.size,
    clients_with_late: lateClientIds.size,
  };
}

export function filterObligations(
  obligations: Obligation[],
  filters: {
    statusFilter?: FiscalStatusFilter;
    scopeFilter?: 'ALL' | TaxCalendarScope;
    clientFilter?: string;
    search?: string;
    todayIso?: string;
  },
): Obligation[] {
  const todayIso = filters.todayIso || new Date().toISOString().slice(0, 10);
  const statusFilter = filters.statusFilter || 'ALL';
  const scopeFilter = filters.scopeFilter || 'ALL';
  const clientFilter = filters.clientFilter || 'ALL';
  const q = (filters.search || '').trim().toLowerCase();

  return obligations.filter((ob) => {
    if (statusFilter === 'late' && ob.status !== 'late') return false;
    if (statusFilter === 'done' && ob.status !== 'done') return false;
    if (statusFilter === 'pending' && ob.status !== 'pending') return false;
    if (statusFilter === 'due_soon' && !isObligationDueSoon(ob, todayIso, 7)) return false;

    if (scopeFilter !== 'ALL' && (ob.scope || 'FEDERAL') !== scopeFilter) return false;
    if (clientFilter !== 'ALL' && ob.client_id !== clientFilter) return false;

    if (q) {
      const hay = `${ob.code} ${ob.name} ${ob.client_name || ''} ${ob.jurisdiction || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

export function buildObligationMatrix(
  obligations: Obligation[],
  todayIso: string,
): ObligationMatrixModel {
  const colMap = new Map<string, ObligationMatrixColumn>();
  const rowMap = new Map<string, ObligationMatrixRow>();

  for (const ob of obligations) {
    const existingCol = colMap.get(ob.code);
    const dueDay = ob.due_date.slice(8, 10);
    if (!existingCol) {
      colMap.set(ob.code, {
        code: ob.code,
        name: ob.name,
        scope: ob.scope || 'FEDERAL',
        earliest_due_date: ob.due_date,
        due_day_label: `Dia ${dueDay}`,
        total: 1,
        done: ob.status === 'done' ? 1 : 0,
        late: ob.status === 'late' ? 1 : 0,
      });
    } else {
      existingCol.total += 1;
      if (ob.status === 'done') existingCol.done += 1;
      if (ob.status === 'late') existingCol.late += 1;
      if (ob.due_date < existingCol.earliest_due_date) {
        existingCol.earliest_due_date = ob.due_date;
        existingCol.due_day_label = `Dia ${dueDay}`;
      }
    }

    let row = rowMap.get(ob.client_id);
    if (!row) {
      row = {
        client_id: ob.client_id,
        client_name: ob.client_name || 'Cliente',
        client_regime: ob.client_regime || 'SIMPLES',
        total: 0,
        done: 0,
        late: 0,
        due_soon: 0,
        cells: {},
      };
      rowMap.set(ob.client_id, row);
    }

    row.total += 1;
    if (ob.status === 'done') row.done += 1;
    if (ob.status === 'late') row.late += 1;
    if (isObligationDueSoon(ob, todayIso, 7)) row.due_soon += 1;
    row.cells[ob.code] = ob;
  }

  const columns = Array.from(colMap.values()).sort((a, b) => {
    if (a.earliest_due_date !== b.earliest_due_date) {
      return a.earliest_due_date.localeCompare(b.earliest_due_date);
    }
    return a.code.localeCompare(b.code, 'pt-BR');
  });

  const rows = Array.from(rowMap.values())
    .map((row) => {
      const normalizedCells: Record<string, Obligation | null> = {};
      for (const col of columns) {
        normalizedCells[col.code] = row.cells[col.code] || null;
      }
      return { ...row, cells: normalizedCells };
    })
    .sort((a, b) => {
      if (b.late !== a.late) return b.late - a.late;
      if (b.due_soon !== a.due_soon) return b.due_soon - a.due_soon;
      const aOpen = a.total - a.done;
      const bOpen = b.total - b.done;
      if (bOpen !== aOpen) return bOpen - aOpen;
      return a.client_name.localeCompare(b.client_name, 'pt-BR');
    });

  return { columns, rows };
}

export function resolveDefaultCalendarMonth(
  competence: string,
  obligations: Obligation[],
): string {
  if (obligations.length > 0) {
    const counts = new Map<string, number>();
    for (const ob of obligations) {
      const ym = ob.due_date.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        counts.set(ym, (counts.get(ym) || 0) + 1);
      }
    }
    let bestMonth = '';
    let bestCount = -1;
    for (const [ym, count] of counts.entries()) {
      if (count > bestCount || (count === bestCount && ym < bestMonth)) {
        bestMonth = ym;
        bestCount = count;
      }
    }
    if (bestMonth) return bestMonth;
  }
  return /^\d{4}-\d{2}$/.test(competence) ? competence : getCurrentCompetence();
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || 1;
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function buildMonthlyCalendarGrid(
  monthKey: string,
  obligations: Obligation[],
  todayIso: string,
): MonthlyCalendarGrid {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));

  const byDate = new Map<string, Obligation[]>();
  let totalInMonth = 0;

  for (const ob of obligations) {
    const dateIso = ob.due_date.slice(0, 10);
    const list = byDate.get(dateIso) || [];
    list.push(ob);
    byDate.set(dateIso, list);
    if (dateIso.startsWith(`${year}-${String(month).padStart(2, '0')}`)) {
      totalInMonth += 1;
    }
  }

  for (const list of byDate.values()) {
    list.sort((a, b) => {
      const weight = (s: Obligation['status']) => (s === 'late' ? 0 : s === 'pending' ? 1 : 2);
      const diff = weight(a.status) - weight(b.status);
      if (diff !== 0) return diff;
      return `${a.code} ${a.client_name}`.localeCompare(`${b.code} ${b.client_name}`, 'pt-BR');
    });
  }

  const firstOfMonth = new Date(year, month - 1, 1);
  const startDow = firstOfMonth.getDay(); // 0 = Sun
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

  const days: CalendarDayCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(year, month - 1, 1 - startDow + i);
    const cy = cellDate.getFullYear();
    const cm = String(cellDate.getMonth() + 1).padStart(2, '0');
    const cd = String(cellDate.getDate()).padStart(2, '0');
    const dateIso = `${cy}-${cm}-${cd}`;
    const cellObs = byDate.get(dateIso) || [];

    let lateCount = 0;
    let dueSoonCount = 0;
    let doneCount = 0;
    for (const ob of cellObs) {
      if (ob.status === 'late') lateCount += 1;
      else if (ob.status === 'done') doneCount += 1;
      else if (isObligationDueSoon(ob, todayIso, 7)) dueSoonCount += 1;
    }

    days.push({
      dateIso,
      dayNumber: cellDate.getDate(),
      inMonth: cellDate.getMonth() === month - 1,
      isToday: dateIso === todayIso,
      obligations: cellObs,
      lateCount,
      dueSoonCount,
      doneCount,
    });
  }

  return {
    year,
    month,
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    monthLabel: `${PT_MONTHS_FULL[month - 1]} de ${year}`,
    days,
    totalInMonth,
  };
}

export function toggleObligationSelection(selected: Set<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleObligationGroupSelection(
  selected: Set<string>,
  ids: string[],
): Set<string> {
  const next = new Set(selected);
  if (ids.length === 0) return next;
  const allSelected = ids.every((id) => next.has(id));
  if (allSelected) {
    for (const id of ids) next.delete(id);
  } else {
    for (const id of ids) next.add(id);
  }
  return next;
}

export function pruneObligationSelection(
  selected: Set<string>,
  visibleObligations: Obligation[],
): Set<string> {
  const visibleIds = new Set(visibleObligations.map((o) => o.id));
  const next = new Set<string>();
  for (const id of selected) {
    if (visibleIds.has(id)) next.add(id);
  }
  return next;
}

export function formatBulkObligationResult(result: BulkObligationsResult): string {
  if (result.action === 'remind') {
    const sentPart =
      result.reminders_sent === 1
        ? '1 lembrete fiscal enviado e registrado na Caixa de Saída'
        : `${result.reminders_sent} lembretes fiscais enviados e registrados na Caixa de Saída`;
    if (result.skipped_count > 0) {
      return `${sentPart}. ${result.skipped_count} item(ns) ignorado(s).`;
    }
    return `${sentPart}.`;
  }

  const verb = result.action === 'complete' ? 'baixada(s)' : 'reaberta(s)';
  const base =
    result.updated_count === 1
      ? `1 obrigação ${verb} com sucesso`
      : `${result.updated_count} obrigações ${verb} com sucesso`;

  if (result.skipped_count > 0) {
    return `${base}. ${result.skipped_count} item(ns) ignorado(s).`;
  }
  return `${base}.`;
}
