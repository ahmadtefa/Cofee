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
      select: { id: true, name: true, pricePiasters: true, categoryId: true, unitType: true, unit: true },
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

  /** طلب العميل: بيتضاف على فاتورة الترابيزة (أو بيفتح واحدة) وبيتبعت للمطبخ على طول. */
  @Public() @Post('menu/:token/order') async order(@Param('token') token: string, @Body() b: any) {
    const table = await this.table(token);
    this.guardRate(token);
    const lines = (b?.lines ?? []).filter((l: any) => l && Number.isInteger(Number(l.itemId)) && Number(l.qty) > 0)
      .map((l: any) => ({ itemId: Number(l.itemId), qty: Number(l.qty), note: typeof l.note === 'string' ? l.note.slice(0, 200) : undefined }));
    if (!lines.length) fail('الطلب فاضي.', 'اختار صنف واحد على الأقل.');
    // منع الطلب المكرر: نفس الأصناف بنفس الكميات من نفس الترابيزة خلال المدة المحددة في الإعدادات
    const win = Number((await this.db.setting.findUnique({ where: { key: 'qrDupWindowSec' } }))?.value ?? 120);
    const last = await this.db.orderRound.findFirst({
      where: { session: { tableId: table.id, status: 'OPEN' }, source: 'QR', at: { gte: new Date(Date.now() - Math.max(1, win) * 1000) } },
      orderBy: { id: 'desc' }, include: { lines: true },
    });
    if (last) {
      const sig = (rows: { itemId: number; qty: number }[]) => rows.map(r => `${r.itemId}:${r.qty}`).sort().join(',');
      if (sig(last.lines) === sig(lines)) fail('الطلب ده اتبعت حالًا.', 'استنى شوية قبل ما تبعته تاني، أو ضيف صنف مختلف.');
    }
    let session = await this.db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    if (!session) session = await this.db.tableSession.create({ data: { activityId: act(), tableId: table.id, openedById: 0 } });
    const added = await this.dining.addLines(0, session.id, lines, 'QR');
    const sent = await this.dining.send(0, session.id, added.roundId);
    return { ok: true, tableNumber: table.number, sessionId: session.id, lines: lines.length, tickets: sent.tickets };
  }
}
