import { BadRequestException } from '@nestjs/common';
import { InvestmentOperationsService } from './investment-operations.service';
import type { CreateInvestmentOperationDto } from './dto/investment-operations.dto';

jest.mock('../goals/goals.service', () => ({
  GoalsService: class GoalsService {},
}));
jest.mock('../portfolio-ledger.service', () => ({
  PortfolioLedgerService: class PortfolioLedgerService {},
}));
jest.mock('../goals/entity/goals.entity', () => ({ Goal: class Goal {} }));
jest.mock('./entity/investment-operations.entity', () => ({
  InvestmentOperation: class InvestmentOperation {},
}));

const goalId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const base: CreateInvestmentOperationDto = {
  goalId,
  platform: 'IOL',
  ticker: 'USD',
  sourceTicker: 'ARS',
  sourceQuantity: 1000,
  type: 'conversion',
  quantity: 1,
  totalAmount: 1,
  currency: 'USD',
  exchangeRateArsPerUsd: 1000,
};

describe('InvestmentOperationsService conversions', () => {
  const validate = jest.fn().mockResolvedValue(undefined);
  const create = jest
    .fn()
    .mockImplementation((_model: unknown, payload: Record<string, unknown>) =>
      Promise.resolve({
        ...payload,
        _id: { toString: () => 'bbbbbbbbbbbbbbbbbbbbbbbb' },
        createdAt: new Date('2026-10-01T00:00:00Z'),
        updatedAt: new Date('2026-10-01T00:00:00Z'),
      }),
    );
  const service = new InvestmentOperationsService(
    {
      run: async (
        _goalId: string,
        _userId: string,
        work: () => Promise<unknown>,
      ) => work(),
    } as never,
    {} as never,
    { create } as never,
    { findOneOwned: jest.fn().mockResolvedValue({}) } as never,
    { validate } as never,
  );

  beforeEach(() => {
    validate.mockClear();
    create.mockClear();
  });

  it('computes unit price from received value and validates the ledger', async () => {
    const result = await service.create(base, 'user');
    expect(result).toMatchObject({
      ticker: 'USD',
      sourceTicker: 'ARS',
      unitPrice: 1,
      totalAmount: 1,
    });
    expect(validate).toHaveBeenCalledWith(
      goalId,
      'user',
      expect.objectContaining({
        sourceTicker: 'ARS',
        sourceQuantity: 1000,
        ticker: 'USD',
        totalAmount: 1,
      }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fees: 0, unitPrice: 1 }),
    );
  });

  it.each([
    [{ sourceTicker: 'USD' }, 'same asset'],
    [
      { sourceTicker: 'USDT', ticker: 'BTC', currency: 'USDT' },
      'USDT valuation',
    ],
    [{ sourceQuantity: 999 }, 'incorrect exchange rate'],
    [{ totalAmount: 2 }, 'cash amount mismatch'],
    [
      {
        ticker: 'USDT',
        sourceTicker: 'USD',
        sourceQuantity: 1,
        quantity: 1,
        totalAmount: 2,
      },
      'cash source mismatch',
    ],
  ])('rejects %s (%s) before persisting', async (changes) => {
    await expect(
      service.create({ ...base, ...changes }, 'user'),
    ).rejects.toThrow(BadRequestException);
    expect(validate).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
