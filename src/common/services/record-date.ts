export function currentRecordDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function newRecordDate(value?: string): Date {
  // Operation forms work with a calendar day. Noon UTC prevents the selected
  // day from moving backwards in Argentina while keeping the ISO date itself
  // equal to the day the user chose.
  const day = value || currentRecordDay();
  return new Date(`${day}T12:00:00.000Z`);
}
