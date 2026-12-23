import { Module } from '@nestjs/common';
import { USE_CASES } from './usecases';
import { ReviewController } from './review.controller';
import { SharedModule } from '@shared/shared.module';
import { AJVService } from './service/AJV.service';
import { Sandbox, SManager } from '../shared/services/sandbox';
import { AmplitudeService } from '@shared/services/amplitude.service';

@Module({
  imports: [SharedModule],
  providers: [...USE_CASES, AJVService, SManager, Sandbox, AmplitudeService],
  controllers: [ReviewController],
})
export class ReviewModule {}
