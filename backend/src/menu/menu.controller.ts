import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Public } from '../auth/guard';
import { PrismaService } from '../prisma.service';
import { DiningService } from '../dining/dining.service';
import { fail } from '../common/errors';
import { activityId as act } from '../common/activity-context';

/**
 * منيو العميل بالـQR: صفحة عامة (مفيش حساب) مربوطة بكود الترابيزة.
 * العميل بيطلب بنفسه، والطلب بيروح المطبخ على طول من غير تأكيد من الكاشيير،
 * وبيدخل على نفس فاتورة الترابيزة المفتوحة.
 */
@Controller()
export class MenuController {
  /** حد بسيط للطلبات: ٨ طلبات في الدقيقة للترابيزة الواحدة (منع العبث بالكود). */
  private hits = new Map<string, number[]>();
  constructor(private db: PrismaService, private dining: DiningService) {}

  private async table(token: string) {
    const t = await this.db.diningTable.findFirst({ where: { token, active: true }, include: { area: true } });
    if (!t) fail('المنيو ده مش شغال.', 'امسح الكود اللي على الترابيزة تاني، أو اطلب من الكاشيير.', 404);
    return t;
  }

  private guardRate(token: string) {
    const now = Date.now();
    const list = (this.hits.get(token) ?? []).filter(t => now - t < 60000);
    if (list.length >= 8) fail('استنى شوية قبل ما تبعت طلب تاني.', 'جرّب بعد دقيقة، أو نادي الكاشيير.');
    list.push(now);
    this.hits.set(token, list);
  }

  /** منيو الترابيزة: اسم المحل، رقم الترابيزة، والأقسام بأصنافها وأسعارها. */
  @Public() @Get('menu/:token') async menu(@Param('token') token: string) {
    const table = await this.table(token);
    const cats = await this.db.category.findMany({ orderBy: { name: 'asc' } });
    const items = await this.db.item.findMany({
      where: { activityId: act(), active: true, kind: { in: ['SOLD', 'PLAY_TICKET'] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, pricePiasters: true, categoryId: true, unitType: true, unit: true,
        optionGroups: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, required: true, multiple: true,
          options: { where: { active: true }, orderBy: { id: 'asc' }, select: { id: true, name: true, priceDeltaPiasters: true, isDefault: true } } } } },
    });
    const shop = await this.db.setting.findUnique({ where: { key: 'shopName' } });
    const groups = cats
      .map(c => ({ id: c.id, name: c.name, items: items.filter(i => i.categoryId === c.id) }))
      .filter(g => g.items.length);
    const uncategorised = items.filter(i => !i.categoryId);
    if (uncategorised.length) groups.push({ id: 0, name: 'أصناف تانية', items: uncategorised });
    const session = await this.db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' }, select: { id: true } });
    return { shopName: shop?.value ?? 'المطعم', tableNumber: table.number, area: table.area.name, sessionOpen: !!session, groups };
  }

  /** حالة الطلب للعميل: اتسجل / بيتجهز / جاهز، والوقت المتوقع لكل قسم. */
  @Public() @Get('menu/:token/status') async status(@Param('token') token: string) {
    const table = await this.table(token);
    const session = await this.db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' }, orderBy: { id: 'desc' } });
    if (!session) return { tableNumber: table.number, sessionOpen: false, stages: null };
    const tickets = await this.db.kitchenTicket.findMany({ where: { sessionId: session.id, status: { not: 'CANCELLED' } } });
    const setting = async (k: string, d: number) => { const v = Number((await this.db.setting.findUnique({ where: { key: k } }))?.value ?? d); return Number.isFinite(v) && v > 0 ? v : d; };
    const limits = { KITCHEN: await setting('prepMinutesKitchen', 15), DRINKS: await setting('prepMinutesDrinks', 10) };
    const now = Date.now();
    const elapsed = (d: Date) => Math.max(0, Math.round((now - d.getTime()) / 60000));
    const lines = tickets.map(t => ({ station: t.station, status: t.status,
      minutes: elapsed(t.readyAt ?? t.startedAt ?? t.createdAt), expected: limits[t.station as 'KITCHEN' | 'DRINKS'] ?? limits.KITCHEN }));
    const expectedMinutes = lines.length ? Math.max(...lines.map(l => l.expected)) : 0;
    const done = lines.length > 0 && lines.every(l => l.status === 'READY' || l.status === 'SERVED');
    return {
      tableNumber: table.number, sessionOpen: true,
      stages: { registered: lines.length > 0, preparing: lines.some(l => l.status === 'PREPARING' || l.status === 'READY' || l.status === 'SERVED'),
        ready: done, served: lines.length > 0 && lines.every(l => l.status === 'SERVED') },
      expectedMinutes, waitedMinutes: lines.length ? Math.max(...lines.map(l => l.minutes)) : 0, lines,
    };
  }

  /** شكوى العميل: زرار «طلبي اتأخر» — بتظهر للكاشيير فورًا، واحدة كل دقيقتين. */
  @Public() @Post('menu/:token/complaint') async complaint(@Param('token') token: string, @Body() b: any) {
    const table = await this.table(token);
    this.guardRate(`${token}:complaint`);
    const session = await this.db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    if (!session) fail('مفيش طلب مفتوح على الترابيزة.', 'لو الطلب خلص، نادي الكاشيير.');
    const recent = await this.db.orderComplaint.findFirst({ where: { sessionId: session.id, at: { gte: new Date(Date.now() - 120000) } } });
    if (recent) fail('الشكوى وصلت خلاص.', 'استنى دقيقتين قبل ما تبعت تاني، أو نادي الكاشيير.');
    const ticket = await this.db.kitchenTicket.findFirst({ where: { sessionId: session.id, status: { in: ['NEW', 'PREPARING', 'READY'] } }, orderBy: { id: 'desc' } });
    const c = await this.db.orderComplaint.create({ data: { activityId: act(), sessionId: session.id, tableNumber: table.number,
      ticketId: ticket?.id ?? null, reason: typeof b?.reason === 'string' ? b.reason.slice(0, 200) : null } });
    const minutes = ticket ? Math.max(0, Math.round((Date.now() - (ticket.startedAt ?? ticket.createdAt).getTime()) / 60000)) : null;
    return { ok: true, complaintId: c.id, tableNumber: table.number, minutes, complaints: await this.db.orderComplaint.count({ where: { sessionId: session.id } }) };
  }

  /** طلب العميل: بيتضاف على فاتورة الترابيزة (أو بيفتح واحدة) وبيتبعت للمطبخ على طول. */
  @Public() @Post('menu/:token/order') async order(@Param('token') token: string, @Body() b: any) {
    const table = await this.table(token);
    this.guardRate(token);
    // مفتاح إرسال من شاشة العميل: أي إعادة إرسال بنفس المفتاح ترجّع نفس الطلب (مفيش تكرار ولا طلبين متزامنين)
    const key = typeof b?.clientKey === 'string' && b.clientKey.length > 0 && b.clientKey.length <= 100 ? b.clientKey : null;
    if (key) {
      const done = await this.db.orderRound.findUnique({ where: { activityId_clientKey: { activityId: act(), clientKey: key } }, include: { lines: true, tickets: true } });
      if (done) return { ok: true, duplicate: true, tableNumber: table.number, sessionId: done.sessionId, lines: done.lines.length, tickets: done.tickets.length };
    }
    const lines = (b?.lines ?? []).filter((l: any) => l && Number.isInteger(Number(l.itemId)) && Number(l.qty) > 0)
      .map((l: any) => ({ itemId: Number(l.itemId), qty: Number(l.qty), note: typeof l.note === 'string' ? l.note.slice(0, 200) : undefined,
        options: Array.isArray(l.options) ? l.options.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : undefined }));
    if (!lines.length) fail('الطلب فاضي.', 'اختار صنف واحد على الأقل.');
    // منع الطلب المكرر: نفس الأصناف بنفس الكميات من نفس الترابيزة خلال المدة المحددة في الإعدادات
    const win = Number((await this.db.setting.findUnique({ where: { key: 'qrDupWindowSec' } }))?.value ?? 120);
    const last = await this.db.orderRound.findFirst({
      where: { session: { tableId: table.id, status: 'OPEN' }, source: 'QR', at: { gte: new Date(Date.now() - Math.max(1, win) * 1000) } },
      orderBy: { id: 'desc' }, include: { lines: true },
    });
    if (last) {
      // البصمة بتشمل الخيارات: نفس الصنف باختيارات مختلفة طلب مختلف، مش تكرار
      const sig = (rows: { itemId: number; qty: number; optionsText?: string | null }[]) =>
        rows.map(r => `${r.itemId}:${r.qty}:${r.optionsText ?? ''}`).sort().join(',');
      const ids = lines.flatMap((l: any) => (l.options ?? []) as number[]);
      const names = ids.length
        ? new Map<number, string>((await this.db.itemOption.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(o => [o.id, o.name] as [number, string]))
        : new Map<number, string>();
      const incoming = lines.map((l: any) => ({ itemId: l.itemId, qty: l.qty,
        optionsText: ((l.options ?? []) as number[]).map(i => names.get(i) ?? '').filter(Boolean).join('، ') }));
      if (sig(last.lines) === sig(incoming)) fail('الطلب ده اتبعت حالًا.', 'استنى شوية قبل ما تبعته تاني، أو ضيف صنف مختلف.');
    }
    let session = await this.db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    if (!session) session = await this.db.tableSession.create({ data: { activityId: act(), tableId: table.id, openedById: 0 } });
    const added = await this.dining.addLines(0, session.id, lines, 'QR', key ?? undefined);
    const sent = await this.dining.send(0, session.id, added.roundId);
    return { ok: true, tableNumber: table.number, sessionId: session.id, lines: lines.length, tickets: sent.tickets };
  }
}
