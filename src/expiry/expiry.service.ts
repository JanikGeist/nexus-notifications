import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../prisma/prisma.service";

/** Notifications deleted per statement by the nightly purge. */
export const PURGE_CHUNK_SIZE = 1_000;

@Injectable()
export class ExpiryService {
  private readonly logger = new Logger(ExpiryService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async purgeExpired(): Promise<void> {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);
    const where = {
      OR: [{ expiresAt: { lte: now } }, { deletedAt: { lte: sevenDaysAgo } }],
    };

    // In chunks: one delete of everything (cascading to channels and
    // deliveries) would hold its locks for as long as it runs.
    let purged = 0;
    for (;;) {
      const batch = await this.prisma.notification.findMany({
        where,
        select: { id: true },
        take: PURGE_CHUNK_SIZE,
      });
      if (batch.length === 0) break;
      const result = await this.prisma.notification.deleteMany({
        where: { id: { in: batch.map((n) => n.id) } },
      });
      purged += result.count;
      if (batch.length < PURGE_CHUNK_SIZE) break;
    }

    if (purged > 0) {
      this.logger.log(`Purged ${purged} expired/deleted notifications`);
    }
  }
}
