import {
  compareLedgerEvents,
  currentRecordDay,
  newRecordDate,
  recordDateBoundary,
  updatedRecordDate,
} from './record-date';

describe('record date', () => {
  it('uses the Buenos Aires calendar day', () => {
    expect(currentRecordDay(new Date('2026-10-01T02:30:00.000Z'))).toBe(
      '2026-09-30',
    );
  });

  it('keeps an explicitly selected historic calendar day', () => {
    const date = newRecordDate('2026-01-15', new Date('2026-01-16T15:00:00Z'));
    expect(currentRecordDay(date)).toBe('2026-01-15');
    expect(date.toISOString()).toBe('2026-01-16T02:59:59.999Z');
  });

  it('uses the actual timestamp for today, including after UTC midnight', () => {
    const now = new Date('2026-12-31T02:30:00.000Z');
    expect(newRecordDate('2026-12-30', now)).toEqual(now);
    expect(newRecordDate(undefined, now)).toEqual(now);
  });

  it('preserves the original timestamp on a same-day edit', () => {
    const current = new Date('2026-12-30T15:48:51.814Z');
    expect(updatedRecordDate('2026-12-30', current)).toEqual(current);
    expect(updatedRecordDate(undefined, current)).toEqual(current);
  });

  it('accepts a timestamp with zone and rejects invalid dates', () => {
    expect(newRecordDate('2026-12-30T12:48:51.814-03:00').toISOString()).toBe(
      '2026-12-30T15:48:51.814Z',
    );
    expect(() => newRecordDate('2026-02-30')).toThrow();
    expect(() => newRecordDate('2026-12-30T12:00:00')).toThrow();
  });

  it('uses inclusive local calendar boundaries for queries', () => {
    expect(recordDateBoundary('2026-12-30').toISOString()).toBe(
      '2026-12-30T03:00:00.000Z',
    );
    expect(recordDateBoundary('2026-12-30', true).toISOString()).toBe(
      '2026-12-31T02:59:59.999Z',
    );
  });

  it('orders new backdated entries by creation while preserving historic priority', () => {
    const date = newRecordDate('2026-12-30', new Date('2026-12-31T15:00:00Z'));
    const earlier = {
      date,
      recordedAt: new Date('2026-12-31T15:00:00Z'),
      priority: 3,
      id: 'a',
    };
    const later = {
      date,
      recordedAt: new Date('2026-12-31T15:01:00Z'),
      priority: 0,
      id: 'b',
    };
    expect(compareLedgerEvents(earlier, later)).toBeLessThan(0);
    const oldDate = new Date('2026-12-30T12:00:00Z');
    expect(
      compareLedgerEvents(
        { ...earlier, date: oldDate },
        { ...later, date: oldDate },
      ),
    ).toBeGreaterThan(0);
  });
});
