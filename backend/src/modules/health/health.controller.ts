import {
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HealthService } from './health.service';
import { LivenessResponseDto } from './dto/liveness-response.dto';
import { ReadinessResponseDto } from './dto/readiness-response.dto';
import { READINESS_STATUS } from './health.constants';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Liveness probe',
    description: 'Confirms the process is up. Does not check dependencies.',
  })
  @ApiResponse({ status: HttpStatus.OK, type: LivenessResponseDto })
  liveness(): LivenessResponseDto {
    return this.healthService.checkHealth();
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness probe',
    description:
      'Reports whether every critical dependency (PostgreSQL, Redis) is reachable.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    type: ReadinessResponseDto,
    description: 'All critical dependencies reachable.',
  })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    type: ReadinessResponseDto,
    description: 'At least one critical dependency is unreachable.',
  })
  async readiness(): Promise<ReadinessResponseDto> {
    const result = await this.healthService.checkReady();

    // Encode readiness in the HTTP status so orchestrators can route on the code
    // alone; the diagnostic body is still returned with the 503.
    if (result.status === READINESS_STATUS.NOT_READY) {
      throw new HttpException(result, HttpStatus.SERVICE_UNAVAILABLE);
    }

    return result;
  }
}
