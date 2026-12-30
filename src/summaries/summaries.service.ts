import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import {
  ledgerReadContext,
  ledgerSession,
} from '../common/services/ledger-context';
import {
  TransferEntry,
  type TransferEntryDocument,
} from '../transfers/entity/transfer-entry.entity';
import {
  CryptoTransferEntry,
  type CryptoTransferEntryDocument,
} from '../transfers/entity/crypto-transfer-entry.entity';
import {
  projectCash,
  moneyUnits,
  sliceBookValue,
  type CashPool,
  type CashProjectionEvent,
} from '../transfers/cash-projection';
import {
  projectPositions,
  type PositionProjectionEvent,
} from '../transfers/position-projection';
import { GoalsMovementsService } from '../goals-movements/goals-movements.service';
import { GoalMovementDocument } from '../goals-movements/entity/goals-movements.entity';
import { GoalsService } from '../goals/goals.service';
import { InvestmentOperationDocument } from '../investment-operations/entity/investment-operations.entity';
import { InvestmentOperationsService } from '../investment-operations/investment-operations.service';
import {
  ICashBalanceSummary,
  IGoalSummaryResponse,
  IMoneyTotals,
  IOpenPositionSummary,
  IPlatformBookValue,
  IPortfolioSummaryResponse,
  IRealizedProfitDetail,
} from './interfaces/summaries.interface';
import { resolveAverageCostAmount } from './average-cost';
import { operationCashEvents } from '../transfers/operation-cash-events';
import { compareLedgerEvents } from '../common/services/record-date';

@Injectable()
export class SummariesService {
  constructor(
    private readonly goalsService: GoalsService,
    private readonly goalsMovementsService: GoalsMovementsService,
    private readonly investmentOperationsService: InvestmentOperationsService,
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(TransferEntry.name)
    private readonly cashEntries: Model<TransferEntryDocument>,
    @InjectModel(CryptoTransferEntry.name)
    private readonly cryptoEntries: Model<CryptoTransferEntryDocument>,
  ) {}

  async getPortfolioSummary(
    userId: string,
  ): Promise<IPortfolioSummaryResponse> {
    if (!ledgerSession())
      return this.snapshot(() => this.getPortfolioSummary(userId));
    const goals = await this.goalsService.findAll({}, userId);
    const summaries: IGoalSummaryResponse[] = [];
    for (const goal of goals)
      summaries.push(await this.getGoalSummary(goal.id, userId));
    const platforms = new Map<string, IMoneyTotals>();

    for (const summary of summaries) {
      for (const item of summary.platformBookValues) {
        platforms.set(
          item.platform,
          this.add(platforms.get(item.platform) ?? this.zero(), item.value),
        );
      }
    }

    const platformBookValues = [...platforms.entries()]
      .map(([platform, value]) => ({ platform, value }))
      .filter(({ value }) =>
        [value.ars, value.usd].some((amount) => amount !== 0),
      )
      .sort((a, b) => b.value.usd - a.value.usd || b.value.ars - a.value.ars);

    return {
      totalBookValue: platformBookValues.reduce(
        (total, item) => this.add(total, item.value),
        this.zero(),
      ),
      platformBookValues,
      goalsCount: goals.length,
      hasUnconvertedAmounts: summaries.some(
        ({ hasUnconvertedAmounts }) => hasUnconvertedAmounts,
      ),
    };
  }

  async getGoalSummary(
    goalId: string,
    userId: string,
  ): Promise<IGoalSummaryResponse> {
    if (!ledgerSession())
      return this.snapshot(() => this.getGoalSummary(goalId, userId));
    const goal = await this.goalsService.findOneOwned(goalId, userId);
    const movements = await this.goalsMovementsService.findByGoal(
      goalId,
      userId,
    );
    const operations = await this.investmentOperationsService.findByGoal(
      goalId,
      userId,
    );
    const cashEntries = await this.cashEntries
      .find({ goalId, userId })
      .session(ledgerSession())
      .exec();
    const cryptoEntries = await this.cryptoEntries
      .find({ goalId, userId })
      .session(ledgerSession())
      .exec();
    const state = { hasUnconvertedAmounts: false };
    const openingCash = goal.openingCashBalances.reduce(
      (total, balance) =>
        this.add(
          total,
          this.convert(
            balance.amount,
            balance.currency,
            balance.exchangeRateArsPerUsd,
            state,
          ),
        ),
      this.zero(),
    );
    const contributions = this.sumMovements(movements, 'contribution', state);
    const withdrawals = this.sumMovements(movements, 'withdrawal', state);
    const investment = this.calculateInvestments(
      operations,
      goal.openingPositions,
      cryptoEntries,
      state,
    );
    const netContributions = this.subtract(contributions, withdrawals);
    let cashBalance = this.add(
      this.subtract(
        this.add(openingCash, netContributions),
        investment.totalBuyCost,
      ),
      investment.totalSellProceeds,
    );
    let cashBalances = this.calculateCashBalances(
      goal.openingCashBalances,
      movements,
      operations,
    );
    let platformBookValues = this.calculatePlatformBookValues(
      goal.openingCashBalances,
      movements,
      operations,
      investment.openPositions,
      state,
    );
    try {
      const opening: CashProjectionEvent[] = goal.openingCashBalances.map(
        (item, index) => ({
          id: 'opening:' + index,
          date: new Date(goal.startDate),
          priority: 0,
          platform: item.platform,
          currency: item.currency,
          direction: 'in',
          amount: item.amount,
          rate: item.exchangeRateArsPerUsd,
        }),
      );
      const events: CashProjectionEvent[] = [
        ...movements.map((item) => ({
          id: item._id.toString(),
          date: item.movementDate,
          recordedAt: item.createdAt,
          priority: item.type === 'contribution' ? 0 : 3,
          platform: item.platform || 'GENERAL',
          currency: item.currency,
          direction:
            item.type === 'contribution' ? ('in' as const) : ('out' as const),
          amount: item.amount,
          rate: item.exchangeRateArsPerUsd,
        })),
        ...operations.flatMap(operationCashEvents),
        ...cashEntries.map((item) => ({
          id: item._id,
          date: item.effectiveAt,
          priority: item.kind === 'cash_in' ? 0 : 3,
          platform: item.platform,
          currency: item.currency,
          direction:
            item.kind === 'cash_in' ? ('in' as const) : ('out' as const),
          amount: 0,
          amountUnits: item.amountUnits,
          bookValue: item.bookValue,
        })),
      ];
      const pools = projectCash(opening, events, new Date(8640000000000000));
      cashBalance = this.zero();
      cashBalances = [];
      const platforms = new Map<string, IMoneyTotals>();
      for (const [key, pool] of pools) {
        const separator = key.lastIndexOf(':');
        const platform = key.slice(0, separator);
        const currency = key.slice(separator + 1) as 'ARS' | 'USD';
        const value = this.poolValue(pool);
        cashBalance = this.add(cashBalance, value);
        platforms.set(
          platform,
          this.add(platforms.get(platform) ?? this.zero(), value),
        );
        if (pool.amount > 0n)
          cashBalances.push({
            platform,
            currency,
            amount: Number(pool.amount) / 1e8,
          });
        state.hasUnconvertedAmounts ||= pool.hasUnconvertedAmounts;
      }
      for (const position of investment.openPositions)
        platforms.set(
          position.platform,
          this.add(
            platforms.get(position.platform) ?? this.zero(),
            position.invested,
          ),
        );
      platformBookValues = [...platforms]
        .map(([platform, value]) => ({ platform, value }))
        .filter(({ value }) => value.ars !== 0 || value.usd !== 0)
        .sort((a, b) => b.value.usd - a.value.usd || b.value.ars - a.value.ars);
    } catch (error: unknown) {
      if (cashEntries.length || !(error instanceof BadRequestException))
        throw error;
      const response = error.getResponse();
      if (
        typeof response === 'string' ||
        !('code' in response) ||
        response.code !== 'INSUFFICIENT_BALANCE'
      )
        throw error;
    }
    const transferIn = this.zero(),
      transferOut = this.zero(),
      transferFees = this.zero();
    for (const entry of [...cashEntries, ...cryptoEntries]) {
      const total = entry.kind.endsWith('_in')
        ? transferIn
        : entry.kind.endsWith('_fee')
          ? transferFees
          : transferOut;
      total.ars = this.round(total.ars + Number(entry.bookValue.ars));
      total.usd = this.round(total.usd + Number(entry.bookValue.usd));
      state.hasUnconvertedAmounts ||= entry.bookValue.hasUnconvertedAmounts;
    }
    const transfersCount = new Set(
      [...cashEntries, ...cryptoEntries].map((item) => item.transferId),
    ).size;
    const portfolioBookValue = this.add(
      cashBalance,
      investment.openPositionValueAtCost,
    );
    const valueInGoalCurrency =
      goal.currency === 'ARS' ? portfolioBookValue.ars : portfolioBookValue.usd;

    return {
      goalId,
      userId: goal.userId,
      goalName: goal.name,
      goalCurrency: goal.currency,
      targetAmount: goal.targetAmount,
      contributions,
      withdrawals,
      netContributions,
      transferIn,
      transferOut,
      transferFees,
      transfersCount,
      totalBuyCost: investment.totalBuyCost,
      totalSellProceeds: investment.totalSellProceeds,
      realizedProfit: investment.realizedProfit,
      realizedProfitDetails: investment.realizedProfitDetails,
      cashBalance,
      cashBalances,
      platformBookValues,
      openPositionValueAtCost: investment.openPositionValueAtCost,
      portfolioBookValue,
      progressPercentage: this.round(
        (valueInGoalCurrency / goal.targetAmount) * 100,
      ),
      openPositionsCount: investment.openPositions.length,
      operationsCount: operations.length,
      hasUnconvertedAmounts: state.hasUnconvertedAmounts,
      openPositions: investment.openPositions,
    };
  }

  private calculatePlatformBookValues(
    openingBalances: Array<{
      platform: string;
      currency: 'ARS' | 'USD' | 'USDT';
      amount: number;
      exchangeRateArsPerUsd?: number | null;
    }>,
    movements: GoalMovementDocument[],
    operations: InvestmentOperationDocument[],
    openPositions: IOpenPositionSummary[],
    state: { hasUnconvertedAmounts: boolean },
  ): IPlatformBookValue[] {
    const values = new Map<string, IMoneyTotals>();
    const apply = (
      platform: string | null | undefined,
      value: IMoneyTotals,
    ) => {
      const normalizedPlatform = platform?.trim().toUpperCase() || 'GENERAL';
      values.set(
        normalizedPlatform,
        this.add(values.get(normalizedPlatform) ?? this.zero(), value),
      );
    };

    for (const balance of openingBalances)
      apply(
        balance.platform,
        this.convert(
          balance.amount,
          balance.currency,
          balance.exchangeRateArsPerUsd,
          state,
        ),
      );
    for (const movement of movements) {
      const converted = this.convert(
        movement.amount,
        movement.currency,
        movement.exchangeRateArsPerUsd,
        state,
      );
      apply(
        movement.platform,
        movement.type === 'contribution'
          ? converted
          : { ars: -converted.ars, usd: -converted.usd },
      );
    }
    for (const operation of operations) {
      if (operation.type === 'conversion') continue;
      const converted = this.convert(
        operation.totalAmount ?? operation.netAmount,
        operation.currency,
        operation.exchangeRateArsPerUsd,
        state,
      );
      apply(
        operation.platform,
        operation.type === 'buy'
          ? { ars: -converted.ars, usd: -converted.usd }
          : converted,
      );
    }
    for (const position of openPositions)
      apply(position.platform, position.invested);

    return [...values.entries()]
      .map(([platform, value]) => ({ platform, value }))
      .filter(({ value }) =>
        [value.ars, value.usd].some((amount) => amount !== 0),
      )
      .sort((a, b) => b.value.usd - a.value.usd || b.value.ars - a.value.ars);
  }

  private calculateCashBalances(
    openingBalances: Array<{
      platform: string;
      currency: 'ARS' | 'USD' | 'USDT';
      amount: number;
    }>,
    movements: GoalMovementDocument[],
    operations: InvestmentOperationDocument[],
  ): ICashBalanceSummary[] {
    const balances = new Map<string, ICashBalanceSummary>();
    const apply = (
      platform: string | null | undefined,
      currency: 'ARS' | 'USD' | 'USDT',
      amount: number,
    ) => {
      const normalizedPlatform = platform?.trim().toUpperCase() || 'GENERAL';
      const key = `${normalizedPlatform}:${currency}`;
      const current = balances.get(key)?.amount ?? 0;
      balances.set(key, {
        platform: normalizedPlatform,
        currency,
        amount: this.round(current + amount),
      });
    };

    for (const balance of openingBalances)
      apply(balance.platform, balance.currency, balance.amount);
    for (const movement of movements)
      apply(
        movement.platform,
        movement.currency,
        movement.type === 'contribution' ? movement.amount : -movement.amount,
      );
    for (const operation of operations) {
      if (operation.type === 'conversion') {
        if (this.isCashCurrency(operation.sourceTicker))
          apply(
            operation.platform,
            operation.sourceTicker,
            -(operation.sourceQuantity ?? 0),
          );
        if (this.isCashCurrency(operation.ticker))
          apply(operation.platform, operation.ticker, operation.quantity);
        continue;
      }
      apply(
        operation.platform,
        operation.currency,
        operation.type === 'buy'
          ? -(operation.totalAmount ?? operation.netAmount)
          : (operation.totalAmount ?? operation.netAmount),
      );
    }

    return [...balances.values()]
      .filter(({ amount }) => amount !== 0)
      .sort(
        (a, b) =>
          a.platform.localeCompare(b.platform) ||
          a.currency.localeCompare(b.currency),
      );
  }

  private sumMovements(
    movements: GoalMovementDocument[],
    type: 'contribution' | 'withdrawal',
    state: { hasUnconvertedAmounts: boolean },
  ): IMoneyTotals {
    return movements
      .filter((movement) => movement.type === type)
      .reduce(
        (total, movement) =>
          this.add(
            total,
            this.convert(
              movement.amount,
              movement.currency,
              movement.exchangeRateArsPerUsd,
              state,
            ),
          ),
        this.zero(),
      );
  }

  private calculateInvestments(
    operations: InvestmentOperationDocument[],
    openingPositions: Array<{
      platform: string;
      ticker: string;
      quantity: number;
      unitPrice?: number | null;
      totalAmount: number;
      currency: 'ARS' | 'USD' | 'USDT';
      exchangeRateArsPerUsd?: number | null;
    }>,
    entries: CryptoTransferEntryDocument[],
    state: { hasUnconvertedAmounts: boolean },
  ) {
    const until = new Date(8640000000000000);
    const opening: PositionProjectionEvent[] = openingPositions.map(
      (item, index) => ({
        id: 'opening:' + index,
        date: new Date(0),
        priority: 0,
        platform: item.platform,
        ticker: item.ticker,
        direction: 'in',
        quantity: moneyUnits(item.quantity),
        amount: item.totalAmount,
        currency: item.currency,
        rate: item.exchangeRateArsPerUsd,
      }),
    );
    const averageCostOpening: PositionProjectionEvent[] = openingPositions.map(
      (item, index) => ({
        id: 'opening-average-cost:' + index,
        date: new Date(0),
        priority: 0,
        platform: item.platform,
        ticker: item.ticker,
        direction: 'in',
        quantity: moneyUnits(item.quantity),
        amount: resolveAverageCostAmount(
          item.quantity,
          item.unitPrice,
          item.totalAmount,
        ),
        currency: item.currency,
        rate: item.exchangeRateArsPerUsd,
      }),
    );
    const pools = projectPositions(opening, [], until);
    const averageCostPools = projectPositions(averageCostOpening, [], until);
    const events: PositionProjectionEvent[] = [
      ...operations.flatMap((item): PositionProjectionEvent[] =>
        item.type === 'conversion'
          ? [
              ...(!this.isCashCurrency(item.sourceTicker)
                ? [
                    {
                      id: `${item._id.toString()}:source`,
                      date: item.operationDate,
                      recordedAt: item.createdAt,
                      priority: 0,
                      platform: item.platform,
                      ticker: item.sourceTicker ?? '',
                      direction: 'out' as const,
                      quantity: moneyUnits(item.sourceQuantity ?? 0),
                    },
                  ]
                : []),
              ...(!this.isCashCurrency(item.ticker)
                ? [
                    {
                      id: item._id.toString(),
                      date: item.operationDate,
                      recordedAt: item.createdAt,
                      priority: 1,
                      platform: item.platform,
                      ticker: item.ticker,
                      direction: 'in' as const,
                      quantity: moneyUnits(item.quantity),
                      amount: item.totalAmount ?? item.netAmount,
                      currency: item.currency,
                      rate: item.exchangeRateArsPerUsd,
                    },
                  ]
                : []),
            ]
          : [
              {
                id: item._id.toString(),
                date: item.operationDate,
                recordedAt: item.createdAt,
                priority: item.type === 'buy' ? 1 : 2,
                platform: item.platform,
                ticker: item.ticker,
                direction:
                  item.type === 'buy' ? ('in' as const) : ('out' as const),
                quantity: moneyUnits(item.quantity),
                amount: item.totalAmount ?? item.netAmount,
                currency: item.currency,
                rate: item.exchangeRateArsPerUsd,
              },
            ],
      ),
      ...entries.map((item) => ({
        id: item._id,
        date: item.effectiveAt,
        priority: item.kind === 'asset_in' ? 0 : 3,
        platform: item.platform,
        ticker: item.ticker,
        direction:
          item.kind === 'asset_in' ? ('in' as const) : ('out' as const),
        quantity:
          BigInt(item.quantityUnits) * 10n ** BigInt(8 - item.quantityScale),
        bookValue: item.bookValue,
      })),
    ].sort(compareLedgerEvents);
    const byId = new Map(operations.map((item) => [item._id.toString(), item]));
    const conversionSources = new Map(
      operations
        .filter(
          (item) =>
            item.type === 'conversion' &&
            !this.isCashCurrency(item.sourceTicker),
        )
        .map((item) => [`${item._id.toString()}:source`, item]),
    );
    const averageCostEvents = new Map<string, PositionProjectionEvent>([
      ...operations.flatMap((item): [string, PositionProjectionEvent][] =>
        item.type === 'conversion'
          ? [
              [
                `${item._id.toString()}:source`,
                {
                  id: `${item._id.toString()}:source`,
                  date: item.operationDate,
                  recordedAt: item.createdAt,
                  priority: 0,
                  platform: item.platform,
                  ticker: item.sourceTicker ?? '',
                  direction: 'out',
                  quantity: moneyUnits(item.sourceQuantity ?? 0),
                },
              ],
              [
                item._id.toString(),
                {
                  id: item._id.toString(),
                  date: item.operationDate,
                  recordedAt: item.createdAt,
                  priority: 1,
                  platform: item.platform,
                  ticker: item.ticker,
                  direction: 'in',
                  quantity: moneyUnits(item.quantity),
                  amount: item.totalAmount ?? item.netAmount,
                  currency: item.currency,
                  rate: item.exchangeRateArsPerUsd,
                },
              ],
            ]
          : [
              [
                item._id.toString(),
                {
                  id: item._id.toString(),
                  date: item.operationDate,
                  recordedAt: item.createdAt,
                  priority: item.type === 'buy' ? 1 : 2,
                  platform: item.platform,
                  ticker: item.ticker,
                  direction: item.type === 'buy' ? 'in' : 'out',
                  quantity: moneyUnits(item.quantity),
                  amount: resolveAverageCostAmount(
                    item.quantity,
                    item.unitPrice,
                    item.totalAmount ?? item.netAmount,
                  ),
                  currency: item.currency,
                  rate: item.exchangeRateArsPerUsd,
                },
              ],
            ],
      ),
      ...entries.map((item): [string, PositionProjectionEvent] => [
        item._id,
        {
          id: item._id,
          date: item.effectiveAt,
          priority: item.kind === 'asset_in' ? 0 : 3,
          platform: item.platform,
          ticker: item.ticker,
          direction: item.kind === 'asset_in' ? 'in' : 'out',
          quantity:
            BigInt(item.quantityUnits) * 10n ** BigInt(8 - item.quantityScale),
          ...(item.kind === 'asset_in' ? { bookValue: item.bookValue } : {}),
        },
      ]),
    ]);
    let totalBuyCost = this.zero(),
      totalSellProceeds = this.zero(),
      realizedProfit = this.zero();
    const realizedProfitDetails: IRealizedProfitDetail[] = [];
    for (const event of events) {
      const conversion = conversionSources.get(event.id);
      if (conversion) {
        const pool = pools.get(
          `${conversion.platform}:${conversion.sourceTicker}`,
        );
        if (!pool)
          throw new Error('Conversi\u00f3n sin posici\u00f3n contable.');
        const book = sliceBookValue(pool, event.quantity);
        state.hasUnconvertedAmounts ||= book.hasUnconvertedAmounts;
        const costBasis = { ars: Number(book.ars), usd: Number(book.usd) };
        const proceeds = this.convert(
          conversion.totalAmount ?? conversion.netAmount,
          conversion.currency,
          conversion.exchangeRateArsPerUsd,
          state,
        );
        const profitOrLoss = this.subtract(proceeds, costBasis);
        realizedProfit = this.add(realizedProfit, profitOrLoss);
        realizedProfitDetails.push({
          operationId: conversion._id.toString(),
          platform: conversion.platform,
          ticker: conversion.sourceTicker!,
          destinationTicker: conversion.ticker,
          quantity: conversion.sourceQuantity!,
          operationDate: conversion.operationDate,
          costBasis,
          proceeds,
          profitOrLoss,
        });
      }
      const operation = byId.get(event.id);
      if (operation && operation.type !== 'conversion') {
        const proceeds = this.convert(
          operation.totalAmount ?? operation.netAmount,
          operation.currency,
          operation.exchangeRateArsPerUsd,
          state,
        );
        if (operation.type === 'buy')
          totalBuyCost = this.add(totalBuyCost, proceeds);
        else {
          const pool = pools.get(operation.platform + ':' + operation.ticker);
          if (!pool) throw new Error('Venta sin posición contable.');
          const book = sliceBookValue(pool, event.quantity);
          state.hasUnconvertedAmounts ||= book.hasUnconvertedAmounts;
          const costBasis = { ars: Number(book.ars), usd: Number(book.usd) };
          const profitOrLoss = this.subtract(proceeds, costBasis);
          totalSellProceeds = this.add(totalSellProceeds, proceeds);
          realizedProfit = this.add(realizedProfit, profitOrLoss);
          realizedProfitDetails.push({
            operationId: operation._id.toString(),
            platform: operation.platform,
            ticker: operation.ticker,
            quantity: operation.quantity,
            operationDate: operation.operationDate,
            costBasis,
            proceeds,
            profitOrLoss,
          });
        }
      }
      projectPositions([], [event], until, pools);
      const averageCostEvent = averageCostEvents.get(event.id);
      if (averageCostEvent)
        projectPositions([], [averageCostEvent], until, averageCostPools);
    }
    const openPositions: IOpenPositionSummary[] = [];
    let openPositionValueAtCost = this.zero();
    for (const [key, pool] of pools) {
      if (pool.amount === 0n) continue;
      state.hasUnconvertedAmounts ||= pool.hasUnconvertedAmounts;
      const quantity = Number(pool.amount) / 1e8,
        invested = this.poolValue(pool);
      const averageCostInvested = this.poolValue(
        averageCostPools.get(key) ?? pool,
      );
      const separator = key.indexOf(':');
      openPositions.push({
        hasUnconvertedAmounts: pool.hasUnconvertedAmounts,
        platform: key.slice(0, separator),
        ticker: key.slice(separator + 1),
        quantity,
        invested,
        averageCost: {
          ars: this.round(averageCostInvested.ars / quantity),
          usd: this.round(averageCostInvested.usd / quantity),
        },
      });
      openPositionValueAtCost = this.add(openPositionValueAtCost, invested);
    }
    return {
      totalBuyCost,
      totalSellProceeds,
      realizedProfit,
      realizedProfitDetails,
      openPositionValueAtCost,
      openPositions,
    };
  }

  private poolValue(pool: CashPool): IMoneyTotals {
    return { ars: Number(pool.ars) / 1e8, usd: Number(pool.usd) / 1e8 };
  }

  private isCashCurrency(value?: string | null): value is 'ARS' | 'USD' {
    return value === 'ARS' || value === 'USD';
  }

  private async snapshot<T>(work: () => Promise<T>): Promise<T> {
    const session = await this.connection.startSession();
    try {
      return await session.withTransaction(
        () => ledgerReadContext.run(session, work),
        {
          readConcern: { level: 'snapshot' },
          readPreference: 'primary',
        },
      );
    } finally {
      await session.endSession();
    }
  }

  private convert(
    amount: number,
    currency: 'ARS' | 'USD' | 'USDT',
    rate: number | null | undefined,
    state: { hasUnconvertedAmounts: boolean },
  ): IMoneyTotals {
    if (currency === 'USDT')
      return {
        ars: rate ? this.round(amount * rate) : 0,
        usd: this.round(amount),
      };
    if (!rate) state.hasUnconvertedAmounts = true;
    return currency === 'ARS'
      ? { ars: this.round(amount), usd: rate ? this.round(amount / rate) : 0 }
      : { ars: rate ? this.round(amount * rate) : 0, usd: this.round(amount) };
  }

  private zero(): IMoneyTotals {
    return { ars: 0, usd: 0 };
  }
  private add(a: IMoneyTotals, b: IMoneyTotals): IMoneyTotals {
    return { ars: this.round(a.ars + b.ars), usd: this.round(a.usd + b.usd) };
  }
  private subtract(a: IMoneyTotals, b: IMoneyTotals): IMoneyTotals {
    return { ars: this.round(a.ars - b.ars), usd: this.round(a.usd - b.usd) };
  }
  private round(value: number): number {
    return Number(value.toFixed(8));
  }
}
