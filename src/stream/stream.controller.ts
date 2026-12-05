import { Controller, Get, Sse, UseGuards } from "@nestjs/common";
import {
  CurrentIdentity,
  ForwardedIdentityGuard,
  type Identity,
} from "@nexusofconstructs/authz";
import type { Observable } from "rxjs";
import { SseService } from "./sse.service";

@Controller()
export class StreamController {
  constructor(private readonly sse: SseService) {}

  @Get("stream")
  @UseGuards(ForwardedIdentityGuard)
  @Sse()
  stream(@CurrentIdentity() identity: Identity): Observable<MessageEvent> {
    return this.sse.subscribe(identity.userId);
  }
}
