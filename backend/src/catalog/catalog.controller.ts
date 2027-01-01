import { Body, Controller, Get, Post } from '@nestjs/common';
import { CatalogService } from './catalog.service';
import { NeedAny } from '../auth/guard';

/** قائمة الأصناف الجاهزة: قراءة القوالب، وتحميلها يدويًا لو صاحب المحل طلب. */
@Controller('catalog')
export class CatalogController {
  constructor(private catalog: CatalogService) {}

  @NeedAny('items_edit', 'settings') @Get('templates') templates() { return this.catalog.templates(); }

  @NeedAny('items_edit', 'settings', 'reports') @Get('needs-review') needsReview() { return this.catalog.needsReview(); }

  @NeedAny('items_edit', 'settings') @Post('seed') seed(@Body() b: any) {
    const template = String(b?.template ?? 'RESTAURANT').toUpperCase();
    const id = Number(b?.activityId) > 0 ? Number(b.activityId) : 0;
    return this.catalog.seed(template, id || undefined);
  }
}
