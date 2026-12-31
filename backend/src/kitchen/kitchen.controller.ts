import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { KitchenService } from './kitchen.service';
import { Need, NeedAny } from '../auth/guard';
import { fail } from '../common/errors';

@Controller()
export class KitchenController {
  constructor(private k: KitchenService) {}

  /** شاشة المطبخ أو المشروبات: أي مستخدم بيدخل (كاشير أو مدير) يقدر يفتحها على أي جهاز. */
  @NeedAny('sell', 'dining_serve') @Get('kitchen/tickets') tickets(@Query('station') station?: string) {
    if (station && station !== 'KITCHEN' && station !== 'DRINKS') fail('المحطة غير معروفة.', 'اختار «مطبخ» أو «مشروبات».');
    return this.k.tickets(station as 'KITCHEN' | 'DRINKS' | undefined);
  }
  /** المحطة فتحت التذكرة: «قيد التحضير» أوتوماتيك. */
  @Need('sell') @Post('kitchen/tickets/:id/start') start(@Param('id', ParseIntPipe) id: number, @Req() r: any) { return this.k.start(r.user.sub, id); }
  @Need('sell') @Post('kitchen/tickets/:id/ready') ready(@Param('id', ParseIntPipe) id: number, @Req() r: any) { return this.k.ready(r.user.sub, id); }
  @Need('sell') @Post('kitchen/tickets/:id/back') back(@Param('id', ParseIntPipe) id: number, @Req() r: any) { return this.k.back(r.user.sub, id); }
  @NeedAny('sell', 'dining_serve') @Post('kitchen/tickets/:id/served') served(@Param('id', ParseIntPipe) id: number, @Req() r: any) { return this.k.served(r.user.sub, id); }
  /** عدّاد الكاشيير: عدد الطلبات اللي في المطبخ وتفاصيلها. */
  @NeedAny('sell', 'dining_serve') @Get('kitchen/counter') counter() { return this.k.counter(); }
  /** تحذير التأخير: طلبات عدّت وقت التجهيز المسموح لقسمها. */
  @Need('sell') @Get('kitchen/late') late() { return this.k.late(); }
  /** شكاوى العملاء اللي لسه ما اتحلّتش. */
  @Need('sell') @Get('kitchen/complaints') complaints() { return this.k.complaints(); }
  @Need('sell') @Post('kitchen/complaints/:id/resolve') resolve(@Param('id', ParseIntPipe) id: number, @Req() r: any) { return this.k.resolveComplaint(r.user.sub, id); }
  @Need('sell') @Get('kitchen/ready') readySince(@Query('since') since?: string) {
    const d = since ? new Date(since) : new Date(Date.now() - 120000);
    if (Number.isNaN(d.getTime())) fail('وقت غير صحيح.', 'الشاشة بتبعت وقت آخر تحديث تلقائيًا؛ حدّث الصفحة.');
    return this.k.readySince(d);
  }
}
