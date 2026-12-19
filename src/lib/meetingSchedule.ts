import type { UserRole } from '../types/crm';

export type MeetingWindowStatus = 'unscheduled' | 'upcoming' | 'active' | 'ended';

export interface MeetingWindowInput {
  starts_at: string;
  duration_min: number;
}

export interface MeetingAvailability {
  status: MeetingWindowStatus;
  isActive: boolean;
  startsAtMs: number | null;
  endsAtMs: number | null;
  startsAtFormatted: string;
  endsAtTimeFormatted: string;
}

export function canUserManageMeeting(role: UserRole | string | null | undefined): boolean {
  return role === 'admin' || role === 'employee';
}

export function formatMeetingDateTimeBr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} às ${hh}:${mi}`;
}

export function formatMeetingTimeBr(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

export function toLocalDateTimeInputValue(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}

export function evaluateMeetingAvailability(
  meeting: MeetingWindowInput | null | undefined,
  now: Date = new Date(),
): MeetingAvailability {
  if (!meeting || !meeting.starts_at) {
    return {
      status: 'unscheduled',
      isActive: false,
      startsAtMs: null,
      endsAtMs: null,
      startsAtFormatted: '',
      endsAtTimeFormatted: '',
    };
  }

  const startsAtMs = new Date(meeting.starts_at).getTime();
  if (Number.isNaN(startsAtMs)) {
    return {
      status: 'unscheduled',
      isActive: false,
      startsAtMs: null,
      endsAtMs: null,
      startsAtFormatted: '',
      endsAtTimeFormatted: '',
    };
  }

  const durationMin = Math.min(240, Math.max(15, Number(meeting.duration_min || 45)));
  const endsAtMs = startsAtMs + durationMin * 60_000;
  const nowMs = now.getTime();

  let status: MeetingWindowStatus;
  if (nowMs < startsAtMs) {
    status = 'upcoming';
  } else if (nowMs > endsAtMs) {
    status = 'ended';
  } else {
    status = 'active';
  }

  return {
    status,
    isActive: status === 'active',
    startsAtMs,
    endsAtMs,
    startsAtFormatted: formatMeetingDateTimeBr(meeting.starts_at),
    endsAtTimeFormatted: formatMeetingTimeBr(endsAtMs),
  };
}
