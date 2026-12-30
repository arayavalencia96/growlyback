import type { InvestmentOperation } from '../investment-operations/entity/investment-operations.entity';
import type { CashProjectionEvent } from './cash-projection';

export function isFiatCurrency(
  ticker?: string | null,
): ticker is 'ARS' | 'USD' {
  return ticker === 'ARS' || ticker === 'USD';
}

export function operationCashEvents(
  operation: InvestmentOperation & { _id: { toString(): string } },
): CashProjectionEvent[] {
  const id = operation._id.toString();
  if (operation.type !== 'conversion')
    return [
      {
        id,
        date: operation.operationDate,
        recordedAt: operation.createdAt,
        priority: operation.type === 'buy' ? 1 : 2,
        platform: operation.platform,
        currency: operation.currency,
        direction: operation.type === 'sell' ? 'in' : 'out',
        amount: operation.totalAmount ?? operation.netAmount,
        rate: operation.exchangeRateArsPerUsd,
      },
    ];

  const events: CashProjectionEvent[] = [];
  if (isFiatCurrency(operation.sourceTicker))
    events.push({
      id: `${id}:source`,
      date: operation.operationDate,
      recordedAt: operation.createdAt,
      priority: 1,
      platform: operation.platform,
      currency: operation.sourceTicker,
      direction: 'out',
      amount: operation.sourceQuantity ?? 0,
      rate: operation.exchangeRateArsPerUsd,
    });
  if (isFiatCurrency(operation.ticker))
    events.push({
      id,
      date: operation.operationDate,
      recordedAt: operation.createdAt,
      priority: 2,
      platform: operation.platform,
      currency: operation.ticker,
      direction: 'in',
      amount: operation.quantity,
      rate: operation.exchangeRateArsPerUsd,
    });
  return events;
}
