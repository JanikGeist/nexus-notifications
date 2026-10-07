import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class ExpiryService {
  private readonly logger = new Logger(ExpiryService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async purgeExpired(): Promise<void> {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);

    const result = await this.prisma.notification.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: new Date() } },
          { deletedAt: { lte: sevenDaysAgo } },
        ],
      },
    });

    if (result.count > 0) {
      this.logger.log(`Purged ${result.count} expired/deleted notifications`);
    }
  }
}
