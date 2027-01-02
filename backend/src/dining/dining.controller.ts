import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Req } from '@nestjs/common';
import { DiningService } from './dining.service';
import { VarianceService } from './variance.service';
import { StockService } from '../stock/stock.service';
import { PrismaService } from '../prisma.service';
import { Need, NeedAny } from '../auth/guard';
import { fail } from '../common/errors';
import { audit } from '../common/audit';
import { activityId as act } from '../common/activity-context';

@Controller()
export class DiningController {
  constructor(private d: DiningService, private v: VarianceService, private stock: StockService, private db: PrismaService) {}

  // ---- الأقسام والترابيزات (مدير أو صاحب المحل) ----
  @NeedAny('settings', 'items_edit') @Get('dining/areas') areas() { return this.d.areas(); }
  @NeedAny('settings', 'items_edit') @Post('dining/areas') addArea(@Body() b: any) { return this.d.saveArea(b ?? {}); }
  @NeedAny('settings', 'items_edit') @Put('dining/areas/:id') editArea(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.d.saveArea({ ...(b ?? {}), id }); }
  @NeedAny('settings', 'items_edit') @Delete('dining/areas/:id') delArea(@Param('id', ParseIntPipe) id: number) { return this.d.deleteArea(id); }

  /** شبكة الترابيزات: أي حد بيبيع يشوفها. */
  @NeedAny('sell', 'dining_order') @Get('dining/tables') grid() { return this.d.grid(); }
  @NeedAny('settings', 'items_edit') @Post('dining/tables') addTable(@Body() b: any) { return this.d.saveTable(b ?? {}); }
  @NeedAny('settings', 'items_edit') @Put('dining/tables/:id') editTable(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.d.saveTable({ ...(b ?? {}), id }); }
  /** عدد ترابيزات القسم: زيادة بتولّد مرقمة بكود QR، ونقص بيوقف من الأعلى (واللي عليها حساب بتفضل). */
  @NeedAny('settings', 'items_edit') @Post('dining/areas/:id/tables-count') count(@Param('id', ParseIntPipe) id: number, @Body() b: any) {
    return this.d.setAreaCount(id, Number(b?.count), b?.numbering === 'VENUE' ? 'VENUE' : 'AREA');
  }
  @NeedAny('settings', 'items_edit') @Delete('dining/tables/:id') delTable(@Param('id', ParseIntPipe) id: number) { return this.d.deleteTable(id); }
  @NeedAny('settings', 'items_edit') @Post('dining/tables/:id/token') rotate(@Param('id', ParseIntPipe) id: number) { return this.d.rotateToken(id); }

  // ---- الحساب المفتوح ----
  @NeedAny('sell', 'dining_order') @Post('dining/tables/:id/open') open(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.open(r.user.sub, id, b?.guests === undefined || b?.guests === null ? undefined : Number(b.guests));
  }
  @NeedAny('sell', 'dining_order') @Get('dining/sessions/:id') bill(@Param('id', ParseIntPipe) id: number) { return this.d.bill(id); }
  @NeedAny('sell', 'dining_order') @Post('dining/sessions/:id/lines') addLines(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.addLines(r.user.sub, id, b?.lines ?? []);
  }
  @NeedAny('sell', 'dining_order') @Post('dining/sessions/:id/send') send(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.send(r.user.sub, id, b?.roundId ? Number(b.roundId) : undefined);
  }
  @Need('sell') @Post('dining/lines/:id/cancel') cancelLine(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.cancelLine(r.user.sub, id, { reason: b?.reason, manager: r.user.perms.includes('void_inv') });
  }
  /** تحويل الترابيزة كلها لترابيزة تانية (العميل غيّر مكانه). */
  @Need('sell') @Post('dining/sessions/:id/transfer') transfer(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.transferSession(r.user.sub, id, Number(b?.toTableId));
  }
  @NeedAny('sell', 'void_inv') @Post('dining/sessions/:id/cancel') cancelSession(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.cancelSession(r.user.sub, id, b?.reason);
  }
  /** التحصيل: بيقفل الحساب بفاتورة بيع عادية. */
  @Need('sell') @Post('dining/sessions/:id/settle') settle(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() r: any) {
    return this.d.settle(r.user.sub, id, b ?? {});
  }

  /** فروق الجرد: الفقد المتوقع (سماحية الهالك) منفصل عن الفرق غير المفسَّر. */
  /** تقييمات العملاء بعد الحساب: بتتعرض للمدير مع المتوسط. */
  @Need('reports') @Get('dining/ratings') async ratings(@Query('from') from?: string, @Query('to') to?: string) {
    const start = from ? new Date(`${from}T00:00:00`) : new Date(new Date().setHours(0, 0, 0, 0));
    const end = to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86400000) : new Date(start.getTime() + 86400000);
    const rows = await this.db.tableRating.findMany({ where: { activityId: act(), at: { gte: start, lt: end } }, orderBy: { at: 'desc' } });
    const average = rows.length ? Math.round((rows.reduce((n, r) => n + r.stars, 0) / rows.length) * 10) / 10 : 0;
    return { from: start, to: end, count: rows.length, average, rows };
  }

  /** فحص سريع بعد الجرد أو الإعدام: أي صنف مكوّناته خلصت يتقفل من المنيو. */
  @NeedAny('items_edit', 'stock_manage') @Post('dining/sold-out/refresh') soldOut() { return this.d.refreshSoldOut(); }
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

  /**
   * هالك سريع في خطوتين: صنف + كمية (والسبب اختياري، افتراضي «هالك»).
   * فوق الحد المحدد في الإعدادات بيحتاج مدير بسبب مكتوب، ونفس الصنف بنفس الكمية خلال دقيقتين بيتوقف
   * (إلا لو المدير عدّاه بنفسه) — عشان ما يتسجلش الهالك مرتين بالغلط.
   */
  @Need('stock_writeoff') @Post('stock/waste') async waste(@Body() b: any, @Req() r: any) {
    const itemId = Number(b?.itemId), qty = Number(b?.qty);
    if (!Number.isInteger(itemId) || itemId <= 0) fail('اختار الصنف.', 'اختار المادة اللي اتلقت بايظة من القايمة.');
    if (!Number.isInteger(qty) || qty <= 0) fail('الكمية غير صحيحة.', 'اكتب كمية صحيحة أكبر من صفر.');
    const item = await this.db.item.findFirst({ where: { id: itemId }, select: { id: true, name: true, costPiasters: true, unitType: true } });
    if (!item) fail('الصنف مش موجود.', 'اختار المادة من القايمة.');
    const manager = r.user.perms.includes('void_inv');
    const reason = (b?.reason ?? '').trim();
    const setting = async (k: string, d: number) => { const v = Number((await this.db.setting.findUnique({ where: { key: k } }))?.value ?? d); return Number.isFinite(v) ? v : d; };
    // تكرار: نفس الصنف بنفس الكمية خلال دقيقتين
    const dup = await this.db.stockMove.findFirst({ where: { itemId, type: 'WRITE_OFF', qty: -qty, at: { gte: new Date(Date.now() - 120000) } }, orderBy: { id: 'desc' } });
    if (dup && !(b?.override === true && manager))
      fail(`الهالك ده اتسجل حالًا («${item.name}» × ${qty}).`, 'لو ده مش تكرار، المدير يقدر يعدّيه بنفسه.');
    // حد الاعتماد: فوق الرقم محتاج مدير + سبب
    const above = await setting('wasteApprovalAbove', 0);
    // الموزون: التكلفة لكل كيلو والكمية بالجرام
    const value = item.unitType === 'WEIGHT' ? Math.round((qty * item.costPiasters) / 1000) : qty * item.costPiasters;
    if (above > 0 && value > above) {
      if (!manager) fail(`هالك بقيمة ${value / 100} أكبر من الحد (${above / 100}).`, 'محتاج موافقة المدير بسبب مكتوب.', 403);
      if (!reason) fail('هالك فوق الحد محتاج سبب مكتوب.', 'اكتب سبب الهالك (بايظ، كوباية وقعت، ...).');
    }
    await this.stock.writeOff(itemId, qty, reason || 'هالك', r.user.sub);
    await audit(this.db, { userId: r.user.sub, action: 'waste', ref: String(itemId), detail: `هالك «${item.name}» × ${qty}${reason ? `: ${reason}` : ''}`, amountPiasters: value });
    return { ok: true, itemId, qty, valuePiasters: value, needsApprovalAbovePiasters: above };
  }

  // ---- خيارات الصنف ----
  @NeedAny('sell', 'items_edit') @Get('items/:id/options') options(@Param('id', ParseIntPipe) id: number) { return this.d.itemOptions(id); }
  @Need('items_edit') @Put('items/:id/options') saveOptions(@Param('id', ParseIntPipe) id: number, @Body() b: any) {
    return this.d.saveItemOptions(id, b?.groups ?? []);
  }

  // ---- الوصفات ----
  @NeedAny('sell', 'items_edit', 'cost', 'reports') @Get('recipes') recipes(@Query('all') all?: string) { return this.d.recipes(all === '1' || all === 'true'); }
  @NeedAny('sell', 'items_edit', 'cost') @Get('items/:id/recipe') recipe(@Param('id', ParseIntPipe) id: number) { return this.d.recipe(id); }
  @Need('items_edit') @Put('items/:id/recipe') saveRecipe(@Param('id', ParseIntPipe) id: number, @Body() b: any) {
    return this.d.saveRecipe(id, b?.parts ?? []);
  }
}
