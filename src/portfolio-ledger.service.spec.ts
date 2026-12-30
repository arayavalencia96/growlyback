import { PortfolioLedgerService } from './portfolio-ledger.service';
import type { IInvestmentOperationCandidate } from './portfolio-ledger.interface';
import { newRecordDate } from './common/services/record-date';

jest.mock('./goals/goals.service', () => ({
  GoalsService: class GoalsService {},
}));
jest.mock('./goals-movements/entity/goals-movements.entity', () => ({
  GoalMovement: class GoalMovement {},
}));
jest.mock(
  './investment-operations/entity/investment-operations.entity',
  () => ({
    InvestmentOperation: class InvestmentOperation {},
  }),
);
jest.mock('./transfers/entity/transfer-entry.entity', () => ({
  TransferEntry: class TransferEntry {},
}));
jest.mock('./transfers/entity/crypto-transfer-entry.entity', () => ({
  CryptoTransferEntry: class CryptoTransferEntry {},
}));

const goalId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const day = new Date('2020-12-30T12:00:00.000Z');
const contribution = {
  _id: 'contribution',
  type: 'contribution',
  amount: 290000,
  currency: 'ARS',
  platform: 'NEXO',
  movementDate: day,
};
const conversion: IInvestmentOperationCandidate = {
  source: 'operation',
  id: 'new',
  type: 'conversion',
  platform: 'NEXO',
  sourceTicker: 'ARS',
  sourceQuantity: 290000,
  ticker: 'BTC',
  quantity: 0.00336521,
  totalAmount: 290000,
  currency: 'ARS',
  date: day,
};

function createLedger(
  movements: object[] = [contribution],
  operations: object[] = [],
  trackingMode = 'legacy',
  transfers: object[] = [],
): PortfolioLedgerService {
  const model = (rows: object[]) => ({
    find: () => ({ session: () => ({ exec: () => Promise.resolve(rows) }) }),
  });
  return new PortfolioLedgerService(
    model(movements) as never,
    model(operations) as never,
    {
      findOneOwned: () =>
        Promise.resolve({
          trackingMode,
          startDate: '2020-01-01',
          openingPositions: [],
          openingCashBalances: [],
        }),
    } as never,
    model(transfers) as never,
    model([]) as never,
  );
}

describe('PortfolioLedgerService legacy cash balances', () => {
  it('allows a conversion after a same-day Cashy contribution', async () => {
    const contributedAt = new Date('2020-12-30T15:48:51.814Z');
    const now = new Date('2020-12-30T15:50:00Z');
    const ledger = createLedger(
      [{ ...contribution, movementDate: contributedAt }],
      [],
      'from_scratch',
    );
    await expect(
      ledger.validate(goalId, 'user', {
        ...conversion,
        date: newRecordDate('2020-12-30', now),
      }),
    ).resolves.toBeUndefined();
    await expect(
      ledger.validate(goalId, 'user', {
        ...conversion,
        date: newRecordDate('2020-12-30', new Date('2020-12-31T15:00:00Z')),
      }),
    ).resolves.toBeUndefined();
    await expect(
      ledger.validate(goalId, 'user', {
        ...conversion,
        date: new Date('2020-12-30T15:47:00Z'),
      }),
    ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_BALANCE' } });
  });

  it('protects the exact timestamp of an existing transfer on the same day', async () => {
    const transfer = {
      _id: 'transfer',
      kind: 'cash_out',
      effectiveAt: new Date('2020-12-30T15:00:00Z'),
      amountUnits: '100',
      currency: 'ARS',
      platform: 'NEXO',
    };
    const ledger = createLedger([contribution], [], 'from_scratch', [transfer]);
    await expect(
      ledger.validate(goalId, 'user', {
        ...conversion,
        date: new Date('2020-12-30T14:00:00Z'),
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      ledger.validate(goalId, 'user', {
        ...conversion,
        date: new Date('2020-12-30T16:00:00Z'),
        sourceQuantity: 289999,
        totalAmount: 289999,
      }),
    ).resolves.toBeUndefined();
  });

  it.each(['legacy', 'from_scratch'])(
    'allows a conversion using the full contributed balance (%s)',
    async (trackingMode) => {
      await expect(
        createLedger([contribution], [], trackingMode).validate(
          goalId,
          'user',
          conversion,
        ),
      ).resolves.toBeUndefined();
    },
  );

  it.each([
    ['insufficient funds', [{ ...contribution, amount: 289999 }]],
    ['different platform', [{ ...contribution, platform: 'IOL' }]],
    ['different currency', [{ ...contribution, currency: 'USD' }]],
    [
      'later contribution',
      [{ ...contribution, movementDate: new Date('2020-12-31T12:00:00Z') }],
    ],
    [
      'historical withdrawal',
      [
        { ...contribution, movementDate: new Date('2020-12-29T12:00:00Z') },
        {
          ...contribution,
          _id: 'withdrawal',
          type: 'withdrawal',
          amount: 1,
          movementDate: new Date('2020-12-30T11:00:00Z'),
        },
      ],
    ],
  ])('rejects a conversion with %s', async (_label, movements) => {
    await expect(
      createLedger(movements as object[]).validate(goalId, 'user', conversion),
    ).rejects.toMatchObject({
      response: {
        code: 'INSUFFICIENT_BALANCE',
        message: 'Insufficient cash in ARS on NEXO',
      },
    });
  });

  it('counts historical buys without enforcing legacy cash deficits retroactively', async () => {
    const historicalBuy = {
      _id: 'buy',
      platform: 'NEXO',
      ticker: 'BTC',
      type: 'buy',
      quantity: 0.001,
      totalAmount: 10000,
      currency: 'ARS',
      operationDate: new Date('2020-12-29T12:00:00Z'),
    };
    const ledger = createLedger([contribution], [historicalBuy]);

    await expect(ledger.validate(goalId, 'user')).resolves.toBeUndefined();
    await expect(
      ledger.validate(goalId, 'user', conversion),
    ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_BALANCE' } });
    await expect(
      ledger.validate(goalId, 'user', {
        ...conversion,
        sourceQuantity: 280000,
        totalAmount: 280000,
      }),
    ).resolves.toBeUndefined();
    await expect(
      ledger.validate(goalId, 'user', undefined, undefined, true),
    ).rejects.toMatchObject({ response: { code: 'INSUFFICIENT_BALANCE' } });
  });
});
