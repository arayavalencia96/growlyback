import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DatabaseService } from '../common/services/database.service';
import { GoalsService } from '../goals/goals.service';
import { PortfolioLedgerService } from '../portfolio-ledger.service';
import {
  CreateInvestmentOperationDto,
  FindInvestmentOperationsQueryDto,
  UpdateInvestmentOperationDto,
} from './dto/investment-operations.dto';
import {
  InvestmentOperation,
  InvestmentOperationDocument,
} from './entity/investment-operations.entity';
import { IInvestmentOperationResponse } from './interfaces/investment-operations.interface';

import { LedgerCoordinator } from '../common/services/ledger-coordinator.service';
import {
  newRecordDate,
  recordDateBoundary,
  updatedRecordDate,
} from '../common/services/record-date';
import { resolveAssetId } from '../assets/asset-catalog';

@Injectable()
export class InvestmentOperationsService {
  constructor(
    private readonly coordinator: LedgerCoordinator,
    @InjectModel(InvestmentOperation.name)
    private readonly operationModel: Model<InvestmentOperationDocument>,
    private readonly databaseService: DatabaseService,
    private readonly goalsService: GoalsService,
    private readonly portfolioLedgerService: PortfolioLedgerService,
  ) {}

  async create(
    dto: CreateInvestmentOperationDto,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    return this.coordinator.run(dto.goalId, userId, () =>
      this.createUnlocked(dto, userId),
    );
  }

  private async createUnlocked(
    dto: CreateInvestmentOperationDto,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    await this.goalsService.findOneOwned(dto.goalId, userId);
    const payload = this.buildPayload({
      ...dto,
      operationDate: newRecordDate(dto.operationDate).toISOString(),
    });
    await this.portfolioLedgerService.validate(dto.goalId, userId, {
      source: 'operation',
      id: 'new',
      platform: payload.platform,
      ticker: payload.ticker,
      type: payload.type,
      quantity: payload.quantity,
      totalAmount: payload.totalAmount,
      currency: payload.currency,
      sourceTicker: payload.sourceTicker,
      sourceQuantity: payload.sourceQuantity,
      date: payload.operationDate,
    });
    const operation = await this.databaseService.create(this.operationModel, {
      ...payload,
      goalId: new Types.ObjectId(dto.goalId),
      userId,
    });
    return this.mapToResponse(operation);
  }

  async findAll(
    query: FindInvestmentOperationsQueryDto,
    userId: string,
  ): Promise<IInvestmentOperationResponse[]> {
    const operations = await this.databaseService.findAll(
      this.operationModel,
      this.buildFilter(query, userId),
      {
        limit: query.limit,
        skip: query.skip,
        sort: { operationDate: -1, createdAt: -1 },
      },
    );
    return operations.map((operation) => this.mapToResponse(operation));
  }

  async findOne(
    id: string,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    return this.mapToResponse(
      await this.databaseService.findOneOrFail(this.operationModel, {
        _id: id,
        userId,
      }),
    );
  }

  async update(
    id: string,
    dto: UpdateInvestmentOperationDto,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    const row = await this.databaseService.findOneOrFail(this.operationModel, {
      _id: id,
      userId,
    });
    return this.coordinator.run(row.goalId.toString(), userId, () =>
      this.updateUnlocked(id, dto, userId),
    );
  }

  private async updateUnlocked(
    id: string,
    dto: UpdateInvestmentOperationDto,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    const current = await this.databaseService.findOneOrFail(
      this.operationModel,
      { _id: id, userId },
    );
    const payload = this.buildPayload({
      goalId: current.goalId.toString(),
      platform: dto.platform ?? current.platform,
      ticker: dto.ticker ?? current.ticker,
      assetId:
        dto.assetId ??
        (dto.ticker === undefined ? current.assetId || undefined : undefined),
      type: dto.type ?? current.type,
      operationDate: updatedRecordDate(
        dto.operationDate,
        current.operationDate,
      ).toISOString(),
      quantity: dto.quantity ?? current.quantity,
      unitPrice: dto.unitPrice ?? current.unitPrice,
      totalAmount: dto.totalAmount ?? current.totalAmount ?? current.netAmount,
      currency: dto.currency ?? current.currency,
      exchangeRateArsPerUsd:
        dto.exchangeRateArsPerUsd === undefined
          ? current.exchangeRateArsPerUsd
          : dto.exchangeRateArsPerUsd,
      notes: dto.notes === undefined ? current.notes : dto.notes,
      sourceTicker:
        dto.sourceTicker === undefined
          ? (current.sourceTicker ?? undefined)
          : dto.sourceTicker,
      sourceQuantity:
        dto.sourceQuantity === undefined
          ? (current.sourceQuantity ?? undefined)
          : dto.sourceQuantity,
    });
    await this.portfolioLedgerService.validate(
      current.goalId.toString(),
      userId,
      {
        source: 'operation',
        id,
        platform: payload.platform,
        ticker: payload.ticker,
        type: payload.type,
        quantity: payload.quantity,
        totalAmount: payload.totalAmount,
        currency: payload.currency,
        sourceTicker: payload.sourceTicker,
        sourceQuantity: payload.sourceQuantity,
        date: payload.operationDate,
      },
      { source: 'operation', id },
    );
    return this.mapToResponse(
      await this.databaseService.updateOneOrFail(
        this.operationModel,
        { _id: id, userId },
        payload,
      ),
    );
  }

  async remove(
    id: string,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    const row = await this.databaseService.findOneOrFail(this.operationModel, {
      _id: id,
      userId,
    });
    return this.coordinator.run(row.goalId.toString(), userId, () =>
      this.removeUnlocked(id, userId),
    );
  }

  private async removeUnlocked(
    id: string,
    userId: string,
  ): Promise<IInvestmentOperationResponse> {
    const current = await this.databaseService.findOneOrFail(
      this.operationModel,
      { _id: id, userId },
    );
    await this.portfolioLedgerService.validate(
      current.goalId.toString(),
      userId,
      undefined,
      { source: 'operation', id },
    );
    return this.mapToResponse(
      await this.databaseService.deleteOneOrFail(this.operationModel, {
        _id: id,
        userId,
      }),
    );
  }

  async findByGoal(
    goalId: string,
    userId: string,
  ): Promise<InvestmentOperationDocument[]> {
    return this.databaseService.findAll(
      this.operationModel,
      { goalId: new Types.ObjectId(goalId), userId },
      { sort: { operationDate: 1, createdAt: 1 } },
    );
  }

  private buildPayload(dto: CreateInvestmentOperationDto) {
    const ticker = dto.ticker.trim().toUpperCase();
    const sourceTicker = dto.sourceTicker?.trim().toUpperCase();
    if (!sourceTicker || !dto.sourceQuantity || sourceTicker === ticker)
      throw new BadRequestException(
        'Una conversi\u00f3n requiere un activo de origen distinto y una cantidad v\u00e1lida.',
      );
    if (dto.currency === 'USDT')
      throw new BadRequestException(
        'Valu\u00e1 la conversi\u00f3n en ARS o USD.',
      );
    if (!dto.exchangeRateArsPerUsd)
      throw new BadRequestException(
        'Ingres\u00e1 una cotizaci\u00f3n ARS por USD.',
      );
    const destinationIsCash = ticker === 'ARS' || ticker === 'USD';
    const sourceIsCash = sourceTicker === 'ARS' || sourceTicker === 'USD';
    if (destinationIsCash && sourceIsCash) {
      const arsQuantity =
        sourceTicker === 'ARS' ? dto.sourceQuantity : dto.quantity;
      const usdQuantity =
        sourceTicker === 'USD' ? dto.sourceQuantity : dto.quantity;
      const rateRoundingTolerance = Math.abs(usdQuantity * 0.005) + 0.01;
      if (
        Math.abs(arsQuantity - usdQuantity * dto.exchangeRateArsPerUsd) >
        rateRoundingTolerance
      )
        throw new BadRequestException(
          'Los montos ARS y USD no coinciden con la cotizaci\u00f3n ingresada.',
        );
    }
    const cashTicker = destinationIsCash
      ? ticker
      : sourceIsCash
        ? sourceTicker
        : null;
    const cashQuantity = destinationIsCash ? dto.quantity : dto.sourceQuantity;
    if (
      cashTicker &&
      (dto.currency !== cashTicker ||
        Math.abs(dto.totalAmount - cashQuantity) > 0.00000001)
    )
      throw new BadRequestException(
        'Para una conversi\u00f3n con ARS o USD, el valor total debe coincidir con la cantidad de esa moneda.',
      );
    const quantity = dto.quantity;
    const unitPrice = Math.max(
      0.00000001,
      this.round(dto.totalAmount / quantity),
    );
    const grossAmount = this.round(quantity * unitPrice);
    const totalAmount = this.round(dto.totalAmount);
    const fees = 0;
    return {
      platform: dto.platform.trim().toUpperCase(),
      ticker,
      assetId: resolveAssetId(dto.ticker, dto.assetId),
      type: dto.type,
      operationDate: dto.operationDate
        ? new Date(dto.operationDate)
        : new Date(),
      quantity,
      unitPrice,
      totalAmount,
      fees,
      grossAmount,
      netAmount: totalAmount,
      currency: dto.currency,
      sourceTicker,
      sourceQuantity: dto.sourceQuantity ?? null,
      exchangeRateArsPerUsd: dto.exchangeRateArsPerUsd ?? null,
      notes: dto.notes ?? null,
    };
  }

  private buildFilter(
    query: FindInvestmentOperationsQueryDto,
    userId: string,
  ): Record<string, unknown> {
    const filter: Record<string, unknown> = { userId };
    if (query.goalId) filter.goalId = new Types.ObjectId(query.goalId);
    if (query.platform) filter.platform = query.platform.trim().toUpperCase();
    if (query.ticker) filter.ticker = query.ticker.trim().toUpperCase();
    if (query.type) filter.type = query.type;
    if (query.currency) filter.currency = query.currency;
    if (query.dateFrom || query.dateTo)
      filter.operationDate = {
        ...(query.dateFrom ? { $gte: recordDateBoundary(query.dateFrom) } : {}),
        ...(query.dateTo
          ? { $lte: recordDateBoundary(query.dateTo, true) }
          : {}),
      };
    return filter;
  }

  private mapToResponse(
    operation: InvestmentOperationDocument,
  ): IInvestmentOperationResponse {
    return {
      id: operation._id.toString(),
      goalId: operation.goalId.toString(),
      userId: operation.userId,
      platform: operation.platform,
      ticker: operation.ticker,
      assetId: operation.assetId ?? '',
      type: operation.type,
      operationDate: operation.operationDate.toISOString(),
      quantity: operation.quantity,
      unitPrice: operation.unitPrice,
      totalAmount: operation.totalAmount ?? operation.netAmount,
      currency: operation.currency,
      exchangeRateArsPerUsd: operation.exchangeRateArsPerUsd ?? null,
      notes: operation.notes ?? null,
      sourceTicker: operation.sourceTicker ?? null,
      sourceQuantity: operation.sourceQuantity ?? null,
      createdAt: operation.createdAt.toISOString(),
      updatedAt: operation.updatedAt.toISOString(),
    };
  }

  private round(value: number): number {
    return Number(value.toFixed(8));
  }
}
