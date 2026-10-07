import { Module } from "@nestjs/common";
import { SseService } from "./sse.service";
import { StreamController } from "./stream.controller";

@Module({
  providers: [SseService],
  controllers: [StreamController],
  exports: [SseService],
})
export class StreamModule {}
