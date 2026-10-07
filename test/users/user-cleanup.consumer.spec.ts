import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@janikgeist/nexus-messaging";
import { PoisonMessageError } from "@janikgeist/nexus-messaging";
import type { PrismaService } from "../../src/prisma/prisma.service";
import {
  UserCleanupConsumer,
  toUserDeleted,
  type UserDeleted,
} from "../../src/users/user-cleanup.consumer";

describe("UserCleanupConsumer", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let definition: ConsumerDefinition<UserDeleted>;

  beforeEach(async () => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    prisma.notification.deleteMany.mockResolvedValue({ count: 4 });
    prisma.notification.updateMany.mockResolvedValue({ count: 1 });
    prisma.userChannelSetting.deleteMany.mockResolvedValue({ count: 2 });
    prisma.webPushSubscription.deleteMany.mockResolvedValue({ count: 1 });
    const consumers = {
      register: jest.fn(async (d: ConsumerDefinition<UserDeleted>) => {
        definition = d;
      }),
    } as unknown as MessageConsumers;
    await new UserCleanupConsumer(
      consumers,
      prisma as unknown as PrismaService,
    ).onModuleInit();
  });

  it("consumes user.user.deleted on notifications.user-cleanup", () => {
    expect(definition.purpose).toBe("user-cleanup");
    expect(definition.bindings).toEqual([
      { exchange: "nexus.events", routingKey: "user.user.deleted" },
    ]);
  });

  it("deletes the user's notifications, settings and push subscriptions", async () => {
    await definition.handle({
      data: { userId: "sub-1" },
    } as ReceivedMessage<UserDeleted>);

    expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
      where: { recipientId: "sub-1" },
    });
    expect(prisma.userChannelSetting.deleteMany).toHaveBeenCalledWith({
      where: { userId: "sub-1" },
    });
    expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: "sub-1" },
    });
  });

  it("keeps notifications they sent to others, without a sender", async () => {
    await definition.handle({
      data: { userId: "sub-1" },
    } as ReceivedMessage<UserDeleted>);

    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: { senderId: "sub-1" },
      data: { senderId: null },
    });
  });

  it("parks an event without a userId", () => {
    expect(() => toUserDeleted({ userId: "" })).toThrow(PoisonMessageError);
  });
});
