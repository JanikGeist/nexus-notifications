import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ForwardedIdentityGuard } from '../authz/forwarded-identity.guard';
import { CurrentIdentity } from '../authz/identity.decorator';
import type { Identity } from '../authz/identity';
import { NotificationsService } from './notifications.service';
import { ListNotificationsDto } from './dto/list-notifications.dto';

@Controller()
@UseGuards(ForwardedIdentityGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@CurrentIdentity() identity: Identity, @Query() dto: ListNotificationsDto) {
    return this.notifications.listForUser(identity.userId, dto);
  }

  @Patch(':id/read')
  async markRead(@Param('id') id: string, @CurrentIdentity() identity: Identity) {
    return this.notifications.markRead(id, identity.userId);
  }

  @Patch(':id/unread')
  async markUnread(@Param('id') id: string, @CurrentIdentity() identity: Identity) {
    return this.notifications.markUnread(id, identity.userId);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAllRead(@CurrentIdentity() identity: Identity) {
    await this.notifications.markAllRead(identity.userId);
  }

  @Post('bulk-read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async bulkMarkRead(@Body() body: { ids: string[] }, @CurrentIdentity() identity: Identity) {
    await this.notifications.bulkMarkRead(body.ids, identity.userId);
  }

  @Post('bulk-unread')
  @HttpCode(HttpStatus.NO_CONTENT)
  async bulkMarkUnread(@Body() body: { ids: string[] }, @CurrentIdentity() identity: Identity) {
    await this.notifications.bulkMarkUnread(body.ids, identity.userId);
  }

  @Post('bulk-delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  async bulkDelete(@Body() body: { ids: string[] }, @CurrentIdentity() identity: Identity) {
    await this.notifications.bulkDelete(body.ids, identity.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentIdentity() identity: Identity) {
    await this.notifications.softDelete(id, identity.userId);
  }
}
