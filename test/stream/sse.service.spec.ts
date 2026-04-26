import { firstValueFrom, take, toArray } from 'rxjs';
import { SseService } from '../../src/stream/sse.service';
import type { Notification } from '@prisma/client';

function makeNotification(id: string): Notification {
  return {
    id,
    recipientId: 'user-1',
    senderId: null,
    title: 'Title',
    body: 'Body',
    payload: null,
    data: null,
    contextKey: null,
    readAt: null,
    deletedAt: null,
    expiresAt: new Date(),
    createdAt: new Date(),
  };
}

describe('SseService', () => {
  let service: SseService;

  beforeEach(() => {
    service = new SseService();
  });

  it('delivers an event to a subscribed user', async () => {
    const notif = makeNotification('n-1');
    const result$ = service.subscribe('user-1').pipe(take(1));

    const emitted = firstValueFrom(result$);
    service.emit('user-1', notif);

    const event = await emitted;
    expect(event.data).toEqual(notif);
  });

  it('does not deliver events intended for a different user', async () => {
    const received: MessageEvent[] = [];
    const sub = service.subscribe('user-1').subscribe((e) => received.push(e));

    service.emit('user-2', makeNotification('n-for-other'));

    await new Promise((r) => setTimeout(r, 20));
    expect(received).toHaveLength(0);
    sub.unsubscribe();
  });

  it('delivers multiple events in order to the correct subscriber', async () => {
    const n1 = makeNotification('n-1');
    const n2 = makeNotification('n-2');

    const result$ = service.subscribe('user-1').pipe(take(2), toArray());
    const emitted = firstValueFrom(result$);

    service.emit('user-1', n1);
    service.emit('user-1', n2);

    const events = await emitted;
    expect(events.map((e) => e.data)).toEqual([n1, n2]);
  });

  it('delivers to multiple independent subscribers for the same user', async () => {
    const notif = makeNotification('n-shared');

    const a$ = firstValueFrom(service.subscribe('user-1').pipe(take(1)));
    const b$ = firstValueFrom(service.subscribe('user-1').pipe(take(1)));

    service.emit('user-1', notif);

    const [a, b] = await Promise.all([a$, b$]);
    expect(a.data).toEqual(notif);
    expect(b.data).toEqual(notif);
  });
});
