import { Injectable } from "@nestjs/common";
import type { Notification } from "@prisma/client";
import { Observable, Subject } from "rxjs";
import { filter, map } from "rxjs/operators";

interface SseEvent {
  userId: string;
  notification: Notification;
}

@Injectable()
export class SseService {
  private readonly events$ = new Subject<SseEvent>();

  emit(userId: string, notification: Notification): void {
    this.events$.next({ userId, notification });
  }

  subscribe(userId: string): Observable<MessageEvent> {
    return this.events$.pipe(
      filter((e) => e.userId === userId),
      map((e) => ({ data: e.notification }) as MessageEvent),
    );
  }
}
