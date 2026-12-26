import { Controller, Get, Header } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '@/auth/public.decorator.js';
import { ContractResponse } from '@/common/contract-response.js';
import { type Health, healthSchema } from '@/contract/health.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  // No query: polled often, it would keep Neon awake
  @Public()
  @Get()
  @SkipThrottle()
  @Header('Cache-Control', 'no-store')
  @ContractResponse(healthSchema)
  health(): Health {
    return { status: 'ok' };
  }
}
