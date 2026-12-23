export type CalendarDotTone = 'error' | 'warning' | 'primary' | 'success';

export interface CalendarMonthCell {
  iso: string;
  day: number;
}

/**
 * Extracts a YYYY-MM-DD calendar key from an ISO timestamp or YYYY-MM-DD date string.
 * Returns null if missing or invalid.
 */
export function extractCalendarDateKey(raw?: string | null): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const isoDateMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDateMatch) return isoDateMatch[1];
  const parsed = Date.parse(s);
  if (Number.isNaN(parsed)) return null;
  const d = new Date(parsed);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getTodayIsoLocal(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function formatCalendarDateBr(iso: string): string {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function groupItemsByCalendarDate<T>(
  items: T[],
  getDate: (item: T) => string | null | undefined,
): { byDate: Record<string, T[]>; undated: T[] } {
  const byDate: Record<string, T[]> = {};
  const undated: T[] = [];

  for (const item of items) {
    const key = extractCalendarDateKey(getDate(item));
    if (!key) {
      undated.push(item);
      continue;
    }
    if (!byDate[key]) byDate[key] = [];
    byDate[key].push(item);
  }

  return { byDate, undated };
}

export function buildCalendarMonthCells(
  year: number,
  month0Based: number,
): (CalendarMonthCell | null)[] {
  const firstWeekday = new Date(year, month0Based, 1).getDay();
  const daysInMonth = new Date(year, month0Based + 1, 0).getDate();
  const cells: (CalendarMonthCell | null)[] = [];

  for (let i = 0; i < firstWeekday; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month0Based + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ iso, day });
  }
  return cells;
}

/**
 * Picks the best initial date to highlight: today if it has items,
 * otherwise the first date with items in the visible month (preferring closest to today),
 * otherwise today.
 */
export function pickInitialCalendarDate(
  byDate: Record<string, unknown[]>,
  todayIso: string,
  year: number,
  month0Based: number,
): string {
  if (byDate[todayIso] && byDate[todayIso].length > 0) {
    return todayIso;
  }
  const monthPrefix = `${year}-${String(month0Based + 1).padStart(2, '0')}-`;
  const monthDates = Object.keys(byDate)
    .filter((k) => k.startsWith(monthPrefix) && byDate[k].length > 0)
    .sort();
  if (monthDates.length === 0) return todayIso;

  // Prefer the first date >= todayIso, else the latest date before todayIso
  const upcoming = monthDates.find((d) => d >= todayIso);
  return upcoming || monthDates[monthDates.length - 1];
}
