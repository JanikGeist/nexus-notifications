import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@nexusofconstructs/messaging";
import { PoisonMessageError } from "@nexusofconstructs/messaging";
import type { Prisma } from "@prisma/client";
import {
  UserCleanupConsumer,
  toUserDeleted,
  type UserDeleted,
} from "../../src/users/user-cleanup.consumer";

describe("UserCleanupConsumer", () => {
  let tx: DeepMockProxy<Prisma.TransactionClient>;
  let definition: ConsumerDefinition<UserDeleted, Prisma.TransactionClient>;

  beforeEach(async () => {
    tx = mockDeep<Prisma.TransactionClient>();
    tx.notification.deleteMany.mockResolvedValue({ count: 4 });
    tx.notification.updateMany.mockResolvedValue({ count: 1 });
    tx.userChannelSetting.deleteMany.mockResolvedValue({ count: 2 });
    tx.webPushSubscription.deleteMany.mockResolvedValue({ count: 1 });
    const consumers = {
      register: jest.fn(
        async (
          d: ConsumerDefinition<UserDeleted, Prisma.TransactionClient>,
        ) => {
          definition = d;
        },
      ),
    } as unknown as MessageConsumers;
    await new UserCleanupConsumer(consumers).onModuleInit();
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
      tx: tx as Prisma.TransactionClient,
    } as ReceivedMessage<UserDeleted, Prisma.TransactionClient>);

    expect(tx.notification.deleteMany).toHaveBeenCalledWith({
      where: { recipientId: "sub-1" },
    });
    expect(tx.userChannelSetting.deleteMany).toHaveBeenCalledWith({
      where: { userId: "sub-1" },
    });
    expect(tx.webPushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: "sub-1" },
    });
  });

  it("keeps notifications they sent to others, without a sender", async () => {
    await definition.handle({
      data: { userId: "sub-1" },
      tx: tx as Prisma.TransactionClient,
    } as ReceivedMessage<UserDeleted, Prisma.TransactionClient>);

    expect(tx.notification.updateMany).toHaveBeenCalledWith({
      where: { senderId: "sub-1" },
      data: { senderId: null },
    });
  });

  it("parks an event without a userId", () => {
    expect(() => toUserDeleted({ userId: "" })).toThrow(PoisonMessageError);
  });
});
