import { BadRequestException } from '@nestjs/common';
import { projectPositions } from './position-projection';
import { newRecordDate } from '../common/services/record-date';

describe('position projection', () => {
  it('uses registration order for backdated conversions on the same day', () => {
    const date = newRecordDate('2026-12-30', new Date('2026-12-31T15:00:00Z'));
    const base = {
      platform: 'NEXO',
      ticker: 'BTC',
      currency: 'USD' as const,
      rate: 1000,
    };
    const incoming = {
      ...base,
      id: 'in',
      date,
      recordedAt: new Date('2026-12-31T15:00:00Z'),
      priority: 1,
      direction: 'in' as const,
      quantity: 100000000n,
      amount: 100,
    };
    const outgoing = {
      ...base,
      id: 'out',
      date,
      recordedAt: new Date('2026-12-31T15:01:00Z'),
      priority: 0,
      direction: 'out' as const,
      quantity: 100000000n,
    };
    expect(
      projectPositions([], [outgoing, incoming], date).get('NEXO:BTC')?.amount,
    ).toBe(0n);
  });
  it('moves quantity and proportional book value without creating gains', () => {
    const positions = projectPositions(
      [],
      [
        {
          id: '1',
          date: new Date('2026-10-01T12:00:00.000Z'),
          priority: 1,
          platform: 'Nexo',
          ticker: 'BTC',
          direction: 'in',
          quantity: 200_000_000n,
          amount: 200,
          currency: 'USD',
          rate: 1000,
        },
        {
          id: '2',
          date: new Date('2026-10-02T12:00:00.000Z'),
          priority: 1,
          platform: 'NEXO',
          ticker: 'btc',
          direction: 'out',
          quantity: 50_000_000n,
        },
      ],
      new Date('2026-10-03T00:00:00.000Z'),
    );

    expect(positions.get('NEXO:BTC')).toMatchObject({
      amount: 150_000_000n,
      ars: 15_000_000_000_000n,
      usd: 15_000_000_000n,
    });
  });

  it('rejects a position debit that exceeds the available quantity', () => {
    expect(() =>
      projectPositions(
        [],
        [
          {
            id: '1',
            date: new Date('2026-10-01T12:00:00.000Z'),
            priority: 1,
            platform: 'BingX',
            ticker: 'USDT',
            direction: 'out',
            quantity: 1n,
          },
        ],
        new Date('2026-10-02T00:00:00.000Z'),
      ),
    ).toThrow(BadRequestException);
  });
});
