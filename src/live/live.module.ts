import { Module } from "@nestjs/common";
import { RealtimePublisher } from "./realtime.publisher";

/** Live inbox updates through nexus-realtime (the bell). */
@Module({ providers: [RealtimePublisher], exports: [RealtimePublisher] })
export class LiveModule {}
