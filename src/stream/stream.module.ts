import { Module } from '@nestjs/common';
import { SseService } from './sse.service';
import { StreamController } from './stream.controller';
import { AuthzModule } from '../authz/authz.module';

@Module({
  imports: [AuthzModule],
  providers: [SseService],
  controllers: [StreamController],
  exports: [SseService],
})
export class StreamModule {}
