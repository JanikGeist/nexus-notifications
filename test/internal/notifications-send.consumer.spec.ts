import { BadRequestException } from "@nestjs/common";
import type { ResolvedAuthzOptions } from "@nexusofconstructs/authz";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@nexusofconstructs/messaging";
import { PoisonMessageError } from "@nexusofconstructs/messaging";
import {
  NotificationsSendConsumer,
  toSendNotificationDto,
} from "../../src/internal/notifications-send.consumer";
import type { NotificationsService } from "../../src/notifications/notifications.service";
import { SendNotificationDto } from "../../src/notifications/dto/send-notification.dto";

const PAYLOAD = {
  recipientType: "user",
  recipientUserId: "3f0c1a52-8a4e-4f3b-9d2a-6f1e2b7c9d10",
  channels: ["browser", "ntfy"],
  message: { title: "Todo due", body: "Water the plants" },
  contextKey: "todo:1",
};

const MESSAGE_ID = "8c4f2b1e-6d3a-4e5f-9a7b-1c2d3e4f5a6b";

async function setup() {
  let definition: ConsumerDefinition<SendNotificationDto> | undefined;
  const consumers = {
    register: jest.fn(async (d: ConsumerDefinition<SendNotificationDto>) => {
      definition = d;
    }),
  } as unknown as MessageConsumers;
  const notifications = { send: jest.fn().mockResolvedValue(undefined) };
  const authz = {
    allowedCallers: ["nexus-todos", "nexus-files"],
  } as ResolvedAuthzOptions;
  const consumer = new NotificationsSendConsumer(
    consumers,
    notifications as unknown as NotificationsService,
    authz,
  );
  await consumer.onModuleInit();
  const handle = async (data: SendNotificationDto, caller = "todos") =>
    definition!.handle({
      envelope: { id: MESSAGE_ID },
      data,
      caller,
    } as ReceivedMessage<SendNotificationDto>);
  return { definition: definition!, notifications, handle };
}

describe("NotificationsSendConsumer", () => {
  it("consumes notifications.send from nexus.commands", async () => {
    const { definition } = await setup();
    expect(definition.purpose).toBe("send");
    expect(definition.bindings).toEqual([
      { exchange: "nexus.commands", routingKey: "notifications.send" },
    ]);
  });

  it("retries a failed send after a delay instead of at once", async () => {
    const { definition } = await setup();
    expect(definition.retry).toEqual({ delayMs: 30_000 });
  });

  it("sends a validated notification like the HTTP endpoint", async () => {
    const { definition, notifications, handle } = await setup();
    const dto = await definition.validate!(PAYLOAD, {} as never);

    await handle(dto);

    expect(dto).toBeInstanceOf(SendNotificationDto);
    expect(notifications.send).toHaveBeenCalledWith(dto, null, {
      messageId: MESSAGE_ID,
    });
  });

  it("parks a command from a service outside ALLOWED_CALLERS", async () => {
    const { notifications, handle } = await setup();
    const dto = await toSendNotificationDto(PAYLOAD);

    await expect(handle(dto, "sharing")).rejects.toThrow(PoisonMessageError);
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it("parks a notification the service rejects as a bad request", async () => {
    const { notifications, handle } = await setup();
    notifications.send.mockRejectedValueOnce(
      new BadRequestException("unknown role"),
    );

    await expect(handle(await toSendNotificationDto(PAYLOAD))).rejects.toThrow(
      PoisonMessageError,
    );
  });

  it("lets other failures through so the message is retried", async () => {
    const { notifications, handle } = await setup();
    notifications.send.mockRejectedValueOnce(new Error("database unavailable"));

    const error = await handle(await toSendNotificationDto(PAYLOAD)).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PoisonMessageError);
  });
});

describe("toSendNotificationDto", () => {
  it.each([
    ["a non-object", "hello", "data is not an object"],
    [
      "an invalid recipient type",
      { ...PAYLOAD, recipientType: "everyone" },
      "recipientType",
    ],
    [
      "a nested error",
      { ...PAYLOAD, message: { title: 1, body: "x" } },
      "message.title",
    ],
    ["an unknown field", { ...PAYLOAD, sender: "x" }, "sender"],
    ["a missing message", { ...PAYLOAD, message: undefined }, "message"],
    [
      "more than 100 recipients",
      {
        ...PAYLOAD,
        recipientType: "users",
        recipientUserIds: Array.from(
          { length: 101 },
          (_, i) => `3f0c1a52-8a4e-4f3b-9d2a-${String(i).padStart(12, "0")}`,
        ),
      },
      "recipientUserIds",
    ],
  ])("parks %s", async (_, data, fragment) => {
    const error = await toSendNotificationDto(data).catch((e) => e);
    expect(error).toBeInstanceOf(PoisonMessageError);
    expect((error as Error).message).toContain(fragment);
  });
});
