import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { HealthModule } from './health.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';

// Mirrors the production @Global RedisModule so HealthModule's dependency on the
// app-wide RedisService resolves without opening a real socket.
@Global()
@Module({
  providers: [
    {
      provide: RedisService,
      useValue: { getClient: () => ({ ping: jest.fn() }) },
    },
  ],
  exports: [RedisService],
})
class MockRedisModule {}

describe('HealthModule', () => {
  it('should_wire_controller_and_service_when_compiled', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [MockRedisModule, HealthModule],
    })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: jest.fn() })
      .compile();

    expect(moduleRef.get(HealthController)).toBeInstanceOf(HealthController);
    expect(moduleRef.get(HealthService)).toBeInstanceOf(HealthService);

    await moduleRef.close();
  });
});
