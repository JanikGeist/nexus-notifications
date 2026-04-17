import { Controller, Get, Sse, UseGuards } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { ForwardedIdentityGuard } from '../authz/forwarded-identity.guard';
import { CurrentIdentity } from '../authz/identity.decorator';
import type { Identity } from '../authz/identity';
import { SseService } from './sse.service';

@Controller()
export class StreamController {
  constructor(private readonly sse: SseService) {}

  @Get('stream')
  @UseGuards(ForwardedIdentityGuard)
  @Sse()
  stream(@CurrentIdentity() identity: Identity): Observable<MessageEvent> {
    return this.sse.subscribe(identity.userId);
  }
}
