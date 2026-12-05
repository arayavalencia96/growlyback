export function currentRecordDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function newRecordDate(value?: string): Date {
  // Operation forms select a calendar day, not a time. Persisting "today" as
  // the current instant made Argentina's evening appear as the following day
  // when the ISO date was rendered in UTC.
  const day = value || currentRecordDay();
  return new Date(`${day}T00:00:00.000Z`);
}
