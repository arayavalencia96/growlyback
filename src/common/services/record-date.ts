export function currentRecordDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function newRecordDate(value?: string): Date {
  const now = new Date();
  // Keep the actual instant for today's entries so they remain ordered after
  // any transfers already performed today. Historical days are stored at noon
  // UTC, which keeps their selected Buenos Aires calendar day intact.
  if (!value || value === currentRecordDay(now)) return now;
  return new Date(`${value}T12:00:00.000Z`);
}
