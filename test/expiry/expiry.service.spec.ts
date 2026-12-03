import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import {
  ExpiryService,
  PURGE_CHUNK_SIZE,
} from "../../src/expiry/expiry.service";
import type { PrismaService } from "../../src/prisma/prisma.service";

const ids = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `n-${from + i}` }));

describe("ExpiryService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: ExpiryService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    service = new ExpiryService(prisma);
    prisma.notification.deleteMany.mockImplementation(((args: {
      where: { id: { in: string[] } };
    }) =>
      Promise.resolve({
        count: args.where.id.in.length,
      })) as never);
  });

  it("purges in chunks of 1,000 until a chunk comes back short", async () => {
    prisma.notification.findMany
      .mockResolvedValueOnce(ids(0, PURGE_CHUNK_SIZE) as never)
      .mockResolvedValueOnce(ids(1000, PURGE_CHUNK_SIZE) as never)
      .mockResolvedValueOnce(ids(2000, 3) as never);

    await service.purgeExpired();

    expect(PURGE_CHUNK_SIZE).toBe(1_000);
    expect(prisma.notification.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 1_000, select: { id: true } }),
    );
    expect(prisma.notification.deleteMany).toHaveBeenCalledTimes(3);
    expect(prisma.notification.deleteMany).toHaveBeenLastCalledWith({
      where: { id: { in: ["n-2000", "n-2001", "n-2002"] } },
    });
  });

  it("selects expired and long-deleted notifications", async () => {
    prisma.notification.findMany.mockResolvedValueOnce([] as never);

    await service.purgeExpired();

    const where = prisma.notification.findMany.mock.calls[0]![0]!.where;
    expect(where).toEqual({
      OR: [
        { expiresAt: { lte: expect.any(Date) } },
        { deletedAt: { lte: expect.any(Date) } },
      ],
    });
    expect(prisma.notification.deleteMany).not.toHaveBeenCalled();
  });
});
