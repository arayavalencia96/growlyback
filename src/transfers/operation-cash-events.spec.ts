import { projectCash } from './cash-projection';
import { operationCashEvents } from './operation-cash-events';
import type { InvestmentOperation } from '../investment-operations/entity/investment-operations.entity';

const date = new Date('2026-10-01T12:00:00.000Z');
const conversion = (
  sourceTicker: string,
  ticker: string,
  sourceQuantity: number,
  quantity: number,
) =>
  ({
    _id: { toString: () => 'conversion-1' },
    type: 'conversion',
    operationDate: date,
    platform: 'IOL',
    sourceTicker,
    ticker,
    sourceQuantity,
    quantity,
    currency:
      ticker === 'ARS' || ticker === 'USD'
        ? ticker
        : sourceTicker === 'ARS' || sourceTicker === 'USD'
          ? sourceTicker
          : 'USD',
    totalAmount:
      ticker === 'ARS' || ticker === 'USD' ? quantity : sourceQuantity,
    exchangeRateArsPerUsd: 1000,
  }) as InvestmentOperation & { _id: { toString(): string } };

describe('operationCashEvents', () => {
  it('debits and credits the respective cash currencies in an ARS/USD conversion', () => {
    const events = operationCashEvents(conversion('ARS', 'USD', 1000, 1));
    expect(events).toMatchObject([
      {
        id: 'conversion-1:source',
        currency: 'ARS',
        direction: 'out',
        amount: 1000,
      },
      { id: 'conversion-1', currency: 'USD', direction: 'in', amount: 1 },
    ]);
    const pools = projectCash(
      [
        {
          id: 'opening',
          date,
          priority: 0,
          platform: 'IOL',
          currency: 'ARS',
          direction: 'in',
          amount: 1000,
          rate: 1000,
        },
      ],
      events,
      date,
    );
    expect(pools.get('IOL:ARS')?.amount).toBe(0n);
    expect(pools.get('IOL:USD')?.amount).toBe(100000000n);
  });

  it('does not create cash events when exchanging one position for another', () => {
    expect(operationCashEvents(conversion('BTC', 'USDT', 0.01, 500))).toEqual(
      [],
    );
    expect(operationCashEvents(conversion('USDT', 'BTC', 500, 0.01))).toEqual(
      [],
    );
  });

  it('credits cash when a position is converted to USD', () => {
    expect(
      operationCashEvents(conversion('USDT', 'USD', 100, 100)),
    ).toMatchObject([{ currency: 'USD', direction: 'in', amount: 100 }]);
  });
});
