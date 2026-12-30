import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Req } from '@nestjs/common';
import { DiningService } from './dining.service';
import { Need, NeedAny } from '../auth/guard';

@Controller()
export class DiningController {
  constructor(private d: DiningService) {}

  // ---- الأقسام والترابيزات (مدير أو صاحب المحل) ----
  @NeedAny('settings', 'items_edit') @Get('dining/areas') areas() { return this.d.areas(); }
  @NeedAny('settings', 'items_edit') @Post('dining/areas') addArea(@Body() b: any) { return this.d.saveArea(b ?? {}); }
  @NeedAny('settings', 'items_edit') @Put('dining/areas/:id') editArea(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.d.saveArea({ ...(b ?? {}), id }); }
  @NeedAny('settings', 'items_edit') @Delete('dining/areas/:id') delArea(@Param('id', ParseIntPipe) id: number) { return this.d.deleteArea(id); }

  /** شبكة الترابيزات: أي حد بيبيع يشوفها. */
  @Need('sell') @Get('dining/tables') grid() { return this.d.grid(); }
  @NeedAny('settings', 'items_edit') @Post('dining/tables') addTable(@Body() b: any) { return this.d.saveTable(b ?? {}); }
  @NeedAny('settings', 'items_edit') @Put('dining/tables/:id') editTable(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.d.saveTable({ ...(b ?? {}), id }); }
  @NeedAny('settings', 'items_edit') @Delete('dining/tables/:id') delTable(@Param('id', ParseIntPipe) id: number) { return this.d.deleteTable(id); }
  @NeedAny('settings', 'items_edit') @Post('dining/tables/:id/token') rotate(@Param('id', ParseIntPipe) id: number) { return this.d.rotateToken(id); }

  // ---- الحساب المفتوح ----
  @Need('sell') @Post('dining/tables/:id/open') open(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.open(r.user.sub, id, b?.guests === undefined || b?.guests === null ? undefined : Number(b.guests));
  }
  @Need('sell') @Get('dining/sessions/:id') bill(@Param('id', ParseIntPipe) id: number) { return this.d.bill(id); }
  @Need('sell') @Post('dining/sessions/:id/lines') addLines(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.addLines(r.user.sub, id, b?.lines ?? []);
  }
  @Need('sell') @Post('dining/sessions/:id/send') send(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.send(r.user.sub, id, b?.roundId ? Number(b.roundId) : undefined);
  }
  @Need('sell') @Post('dining/lines/:id/cancel') cancelLine(@Param('id', ParseIntPipe) id: number, @Req() r: any) { return this.d.cancelLine(r.user.sub, id); }
  @NeedAny('sell', 'void_inv') @Post('dining/sessions/:id/cancel') cancelSession(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.cancelSession(r.user.sub, id, b?.reason);
  }
  /** التحصيل: بيقفل الحساب بفاتورة بيع عادية. */
  @Need('sell') @Post('dining/sessions/:id/settle') settle(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.settle(r.user.sub, id, b ?? {});
  }

  // ---- الوصفات ----
  @NeedAny('sell', 'items_edit', 'cost') @Get('items/:id/recipe') recipe(@Param('id', ParseIntPipe) id: number) { return this.d.recipe(id); }
  @Need('items_edit') @Put('items/:id/recipe') saveRecipe(@Param('id', ParseIntPipe) id: number, @Body() b: any) {
    return this.d.saveRecipe(id, b?.parts ?? []);
  }
}
