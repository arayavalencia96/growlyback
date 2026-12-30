import { BadRequestException } from '@nestjs/common';

const recordDayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function currentRecordDay(now = new Date()): string {
  return recordDayFormatter.format(now);
}

function isRecordDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function startOfRecordDay(day: string): number {
  const utcMidnight = Date.parse(`${day}T00:00:00.000Z`);
  let low = utcMidnight - 86400000;
  let high = utcMidnight + 86400000;
  // Resolve the local calendar boundary with the timezone database, including DST.
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (currentRecordDay(new Date(middle)) < day) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function recordDateBoundary(value: string, endOfDay = false): Date {
  if (isRecordDay(value)) {
    const day = new Date(`${value}T12:00:00.000Z`);
    if (!Number.isFinite(day.getTime()) || currentRecordDay(day) !== value)
      throw new BadRequestException('La fecha no es valida.');
    if (!endOfDay) return new Date(startOfRecordDay(value));
    day.setUTCDate(day.getUTCDate() + 1);
    return new Date(startOfRecordDay(day.toISOString().slice(0, 10)) - 1);
  }
  const date = new Date(value);
  if (
    !/T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(date.getTime())
  )
    throw new BadRequestException('La fecha debe incluir su zona horaria.');
  return date;
}

export function newRecordDate(value?: string, now = new Date()): Date {
  if (!value || value === currentRecordDay(now)) return now;
  // A date-only backdated entry has no known time: append it to that day.
  return recordDateBoundary(value, true);
}

export function updatedRecordDate(
  value: string | undefined,
  current: Date,
): Date {
  if (!value || value === currentRecordDay(current)) return current;
  return newRecordDate(value);
}

interface LedgerEventOrder {
  date: Date;
  recordedAt?: Date;
  priority: number;
  id: string;
}

export function compareLedgerEvents(
  a: LedgerEventOrder,
  b: LedgerEventOrder,
): number {
  const dateOrder = a.date.getTime() - b.date.getTime();
  if (dateOrder) return dateOrder;
  // Only date-only entries appended to the day use their registration order.
  // Keep the original priority order for existing timestamps and transfers.
  const isDayEnd =
    a.date.getUTCMilliseconds() === 999 &&
    currentRecordDay(a.date) !==
      currentRecordDay(new Date(a.date.getTime() + 1));
  const recordedOrder = isDayEnd
    ? (a.recordedAt ?? a.date).getTime() - (b.recordedAt ?? b.date).getTime()
    : 0;
  return recordedOrder || a.priority - b.priority || a.id.localeCompare(b.id);
}
