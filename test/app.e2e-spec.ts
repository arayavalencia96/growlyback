import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { ConnectionStates } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';
import { HealthController } from '../src/health/health.controller';
import { HealthService } from '../src/health/health.service';

describe('HealthController (e2e)', () => {
  let app: INestApplication<App>;
  const ping = jest.fn<Promise<void>, []>();

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: getConnectionToken(),
          useValue: {
            readyState: ConnectionStates.connected,
            db: { admin: () => ({ ping }) },
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /health responds with 200 when MongoDB responds', () => {
    ping.mockResolvedValueOnce(undefined);
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect(({ body }: { body: unknown }) => {
        expect(body).toMatchObject({
          ok: true,
          result: { status: 'up', database: { status: 'up' } },
        });
      });
  });

  it('GET /health responds with 503 when MongoDB is unavailable', () => {
    ping.mockRejectedValueOnce(new Error('MongoDB is unavailable'));
    return request(app.getHttpServer())
      .get('/health')
      .expect(503)
      .expect(({ body }: { body: unknown }) => {
        expect(body).toMatchObject({
          ok: false,
          result: { status: 'down', database: { status: 'down' } },
        });
      });
  });
});
