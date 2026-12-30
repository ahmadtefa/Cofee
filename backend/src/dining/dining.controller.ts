import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Req } from '@nestjs/common';
import { DiningService } from './dining.service';
import { VarianceService } from './variance.service';
import { StockService } from '../stock/stock.service';
import { PrismaService } from '../prisma.service';
import { Need, NeedAny } from '../auth/guard';
import { fail } from '../common/errors';

@Controller()
export class DiningController {
  constructor(private d: DiningService, private v: VarianceService, private stock: StockService, private db: PrismaService) {}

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
  @Need('sell') @Post('dining/lines/:id/cancel') cancelLine(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.cancelLine(r.user.sub, id, { reason: b?.reason, manager: r.user.perms.includes('void_inv') });
  }
  @NeedAny('sell', 'void_inv') @Post('dining/sessions/:id/cancel') cancelSession(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.cancelSession(r.user.sub, id, b?.reason);
  }
  /** التحصيل: بيقفل الحساب بفاتورة بيع عادية. */
  @Need('sell') @Post('dining/sessions/:id/settle') settle(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.settle(r.user.sub, id, b ?? {});
  }

  /** فروق الجرد: الفقد المتوقع (سماحية الهالك) منفصل عن الفرق غير المفسَّر. */
  @Need('reports') @Get('dining/variance') variance(@Query('from') from?: string, @Query('to') to?: string) {
    const ok = (v?: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
    if (!ok(from) || !ok(to)) fail('التاريخ غير صحيح.', 'اختار التاريخ من التقويم (سنة-شهر-يوم).');
    const f = from ? new Date(`${from}T00:00:00`) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const t = to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86400000) : new Date();
    return this.v.report(f, t);
  }

  /** تقرير تذاكر اللعب: إيراد منفصل جانب الأكل والمشروبات (نفس الدرج ونفس الفاتورة). */
  @Need('reports') @Get('reports/play-tickets') async playTickets(@Query('from') from?: string, @Query('to') to?: string) {
    const ok = (v?: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
    if (!ok(from) || !ok(to)) fail('التاريخ غير صحيح.', 'اختار التاريخ من التقويم (سنة-شهر-يوم).');
    const f = from ? new Date(`${from}T00:00:00`) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const t = to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86400000) : new Date();
    const rows = await this.db.saleLine.findMany({
      where: { item: { kind: 'PLAY_TICKET' }, sale: { at: { gte: f, lt: t }, status: { in: ['POSTED', 'PARTIALLY_RETURNED'] } } },
      select: { itemId: true, qty: true, unitPricePiasters: true, lineDiscountPiasters: true, item: { select: { name: true } } },
    });
    const by = new Map<number, { itemId: number; name: string; qty: number; amountPiasters: number }>();
    for (const r of rows) {
      const cur = by.get(r.itemId) ?? { itemId: r.itemId, name: r.item.name, qty: 0, amountPiasters: 0 };
      cur.qty += r.qty;
      cur.amountPiasters += r.unitPricePiasters * r.qty - r.lineDiscountPiasters;
      by.set(r.itemId, cur);
    }
    const list = [...by.values()].sort((a, b) => b.amountPiasters - a.amountPiasters);
    return { from: f, to: t, items: list, totalPiasters: list.reduce((n, r) => n + r.amountPiasters, 0), totalQty: list.reduce((n, r) => n + r.qty, 0) };
  }

  /** هالك سريع في خطوتين: صنف + كمية (والسبب اختياري، افتراضي «هالك»). */
  @Need('stock_writeoff') @Post('stock/waste') async waste(@Body() b: any, @Req() r: any) {
    const itemId = Number(b?.itemId), qty = Number(b?.qty);
    if (!Number.isInteger(itemId) || itemId <= 0) fail('اختار الصنف.', 'اختار المادة اللي اتلقت بايظة من القايمة.');
    if (!Number.isInteger(qty) || qty <= 0) fail('الكمية غير صحيحة.', 'اكتب كمية صحيحة أكبر من صفر.');
    await this.stock.writeOff(itemId, qty, (b?.reason ?? '').trim() || 'هالك', r.user.sub);
    return { ok: true, itemId, qty };
  }

  // ---- الوصفات ----
  @NeedAny('sell', 'items_edit', 'cost') @Get('items/:id/recipe') recipe(@Param('id', ParseIntPipe) id: number) { return this.d.recipe(id); }
  @Need('items_edit') @Put('items/:id/recipe') saveRecipe(@Param('id', ParseIntPipe) id: number, @Body() b: any) {
    return this.d.saveRecipe(id, b?.parts ?? []);
  }
}
