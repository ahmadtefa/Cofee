import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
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
  /**
   * حد بسيط للطلبات على الترابيزة الواحدة (منع العبث بالكود، مش منع العملاء).
   * الافتراضي ٦٠ في الدقيقة وبيتظبط من الإعدادات (`menuRatePerMinute`)، والطلبات اللي جاية
   * من شبكة المكان المحلية (١٠/١٧٢/١٩٢/١٢٧) مش بتتحسب: كل العملاء على نفس شبكة الواي فاي،
   * فحد بالـIP كان هيمنعهم كلهم. الرقم بيتحسب لكل ترابيزة، مش لكل IP.
   */
  private hits = new Map<string, number[]>();
  private limit = 60;

  /** هل الطلب جاي من شبكة محلية؟ (الواي فاي بتاع المكان) */
  private isLan(ip?: string) {
    const s = String(ip ?? '').replace('::ffff:', '');
    return s === '::1' || s === '127.0.0.1' || s.startsWith('127.') || s.startsWith('10.') ||
      s.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[01])\./.test(s);
  }
  constructor(private db: PrismaService, private dining: DiningService) {}

  private limitReadAt = 0;
  private async refreshLimit() {
    if (Date.now() - this.limitReadAt < 60000) return;
    this.limitReadAt = Date.now();
    const v = Number((await this.db.setting.findUnique({ where: { key: 'menuRatePerMinute' } }))?.value ?? 0);
    this.limit = Number.isFinite(v) && v > 0 ? Math.min(v, 600) : 60;
  }

  private async table(token: string) {
    const t = await this.db.diningTable.findFirst({ where: { token, active: true }, include: { area: true } });
    if (!t) fail('المنيو ده مش شغال.', 'امسح الكود اللي على الترابيزة تاني، أو اطلب من الكاشيير.', 404);
    return t;
  }

  private guardRate(token: string, ip?: string) {
    // شبكة المكان: مفيش حد على الترابيزة (كل العملاء على نفس الـIP)
    if (this.isLan(ip)) return;
    const now = Date.now();
    const list = (this.hits.get(token) ?? []).filter(t => now - t < 60000);
    if (list.length >= this.limit) fail('استنى شوية قبل ما تبعت طلب تاني.', 'جرّب بعد دقيقة، أو نادي الكاشيير.');
    list.push(now);
    this.hits.set(token, list);
  }

  /** منيو الترابيزة: اسم المحل، رقم الترابيزة، والأقسام بأصنافها وأسعارها. */
  @Public() @Get('menu/:token') async menu(@Param('token') token: string) {
    const table = await this.table(token);
    await this.refreshLimit();
    const cats = await this.db.category.findMany({ orderBy: { name: 'asc' } });
    const items = await this.db.item.findMany({
      where: { activityId: act(), active: true, kind: { in: ['SOLD', 'PLAY_TICKET'] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, nameEn: true, pricePiasters: true, categoryId: true, unitType: true, unit: true,
        image: { select: { updatedAt: true } },
        optionGroups: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, required: true, multiple: true,
          options: { where: { active: true }, orderBy: { id: 'asc' }, select: { id: true, name: true, priceDeltaPiasters: true, isDefault: true } } } } },
    });
    const shop = await this.db.setting.findUnique({ where: { key: 'shopName' } });
    // صورة الصنف بتتبعت كنسخة (imageV) والمنيو بيجيبها من /menu/<token>/image/<id>:
    // base64 جوه الرد كان هيتقل الصفحة على الموبايل، والكاش بيتصرف لو الصورة اتغيرت.
    const withImage = items.map(({ image, ...it }: any) => ({ ...it, imageV: image ? image.updatedAt.getTime() : null }));
    const groups = cats
      .map(c => ({ id: c.id, name: c.name, items: withImage.filter(i => i.categoryId === c.id) }))
      .filter(g => g.items.length);
    const uncategorised = withImage.filter(i => !i.categoryId);
    if (uncategorised.length) groups.push({ id: 0, name: 'أصناف تانية', items: uncategorised });
    const session = await this.db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' }, select: { id: true } });
    return { shopName: shop?.value ?? 'المطعم', tableNumber: table.number, area: table.area.name, sessionOpen: !!session, groups };
  }

  /** حالة الطلب للعميل: اتسجل / بيتجهز / جاهز، والوقت المتوقع لكل قسم. */
  /** صورة الصنف اللي العميل يشوفها في المنيو: صفحة عامة، والكود اللي بيحميها هو كود الترابيزة. */
  @Public() @Get('menu/:token/image/:itemId')
  async image(@Param('token') token: string, @Param('itemId') itemId: string, @Res() res: any) {
    await this.table(token);
    const id = Number(itemId);
    const row = Number.isInteger(id) ? await this.db.itemImage.findUnique({ where: { itemId: id } }) : null;
    const item = row ? await this.db.item.findFirst({ where: { id, active: true, kind: { in: ['SOLD', 'PLAY_TICKET'] } }, select: { id: true } }) : null;
    if (!row || !item) { res.status(404).json({ message: 'مفيش صورة للصنف ده.' }); return; }
    const buf = Buffer.from(row.data, 'base64');
    const png = buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    res.setHeader('Content-Type', png ? 'image/png' : 'image/jpeg');
    res.setHeader('Content-Length', String(buf.length));
    // الكاش يوم: الصورة بتتغير بنسخة جديدة في اللينك نفسها (imageV)
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(buf);
  }

  @Public() @Get('menu/:token/status') async status(@Param('token') token: string) {
    const table = await this.table(token);
    // آخر حساب على الترابيزة (مفتوح أو مقفول): المقفول بيفتح شاشة التقييم بعد ما العميل يخلص
    const session = await this.db.tableSession.findFirst({ where: { tableId: table.id }, orderBy: { id: 'desc' } });
    if (!session) return { tableNumber: table.number, sessionOpen: false, stages: null, settled: false, rated: false };
    if (session.status !== 'OPEN') {
      const rated0 = !!(await this.db.tableRating.findUnique({ where: { activityId_sessionId: { activityId: act(), sessionId: session.id } }, select: { id: true } }));
      return { tableNumber: table.number, sessionOpen: false, stages: null, settled: session.status === 'SETTLED', rated: rated0 };
    }
    const tickets = await this.db.kitchenTicket.findMany({ where: { sessionId: session.id, status: { not: 'CANCELLED' } } });
    const setting = async (k: string, d: number) => { const v = Number((await this.db.setting.findUnique({ where: { key: k } }))?.value ?? d); return Number.isFinite(v) && v > 0 ? v : d; };
    const limits = { KITCHEN: await setting('prepMinutesKitchen', 15), DRINKS: await setting('prepMinutesDrinks', 10) };
    const now = Date.now();
    const elapsed = (d: Date) => Math.max(0, Math.round((now - d.getTime()) / 60000));
    const lines = tickets.map(t => ({ station: t.station, status: t.status,
      minutes: elapsed(t.readyAt ?? t.startedAt ?? t.createdAt), expected: limits[t.station as 'KITCHEN' | 'DRINKS'] ?? limits.KITCHEN }));
    const expectedMinutes = lines.length ? Math.max(...lines.map(l => l.expected)) : 0;
    const done = lines.length > 0 && lines.every(l => l.status === 'READY' || l.status === 'SERVED');
    // عدّاد لكل جولة طلب لوحدها: الجولة بتبدأ من وقت قبولها، والمدة = أطول وقت تحضير في محطاتها
    const byRound = new Map<number, typeof tickets>();
    for (const t of tickets) { const k = t.roundId ?? 0; byRound.set(k, [...(byRound.get(k) ?? []), t]); }
    // وقت الطلب = أطول وقت تحضير بين أصنافه؛ والصنف اللي ملوش وقت بياخد وقت محطته
    const roundItems = await this.db.orderLine.findMany({
      where: { roundId: { in: [...byRound.keys()] } },
      select: { roundId: true, itemId: true, station: true },
    });
    // وقت التحضير المسجل على الصنف نفسه (لو موجود)، وإلا وقت محطته من الإعدادات
    const prepRows = await this.db.item.findMany({ where: { id: { in: [...new Set(roundItems.map(r => r.itemId))] } }, select: { id: true, prepMinutes: true } });
    const prepById = new Map(prepRows.map(i => [i.id, i.prepMinutes]));
    const prepOfRound = (roundId: number) => {
      const rows = roundItems.filter(r => r.roundId === roundId);
      const mins = rows.map(r => prepById.get(r.itemId) ?? limits[(r.station === 'DRINKS' ? 'DRINKS' : 'KITCHEN') as 'KITCHEN' | 'DRINKS'] ?? limits.KITCHEN);
      return mins.length ? Math.max(...mins) : 0;
    };
    const rounds = [...byRound.entries()].map(([roundId, ts]) => {
      const expected = prepOfRound(roundId) || Math.max(...ts.map(t => limits[t.station as 'KITCHEN' | 'DRINKS'] ?? limits.KITCHEN));
      const at = ts.reduce((min, t) => (t.createdAt < min ? t.createdAt : min), ts[0].createdAt);
      const elapsed = Math.max(0, Math.round((now - at.getTime()) / 60000));
      const ready = ts.every(t => t.status === 'READY' || t.status === 'SERVED');
      const preparing = ts.some(t => t.status === 'PREPARING' || t.status === 'READY' || t.status === 'SERVED');
      const remaining = Math.max(0, expected - elapsed);
      return { roundId, at, expectedMinutes: expected, elapsedMinutes: elapsed, remainingMinutes: remaining, ready, preparing,
        stations: [...new Set(ts.map(t => t.station))],
        // READY = خلص، COUNTDOWN = فاضل وقت، WORKING = الوقت خلص ولسه شغال
        status: ready ? 'READY' : remaining > 0 ? 'COUNTDOWN' : 'WORKING' };
    }).sort((a, b) => a.roundId - b.roundId);
    const allReady = rounds.length > 0 && rounds.every(r => r.ready);
    const rated = !!(await this.db.tableRating.findUnique({ where: { activityId_sessionId: { activityId: act(), sessionId: session.id } }, select: { id: true } }));
    return {
      tableNumber: table.number, sessionOpen: true, settled: false, rated, rounds, allReady,
      stages: { registered: lines.length > 0, preparing: lines.some(l => l.status === 'PREPARING' || l.status === 'READY' || l.status === 'SERVED'),
        ready: done, served: lines.length > 0 && lines.every(l => l.status === 'SERVED') },
      expectedMinutes, waitedMinutes: lines.length ? Math.max(...lines.map(l => l.minutes)) : 0, lines,
    };
  }

  /**
   * «شوف حسابي»: إجمالي حساب الترابيزة للعميل هو بس، في أي وقت، من غير موافقة الكاشيير
   * ومن غير ما يغيّر أي حاجة. بيورجّع السطور والإجمالي، ولو الحساب اتقفل بيرجّع آخر حساب.
   */
  @Public() @Get('menu/:token/bill') async bill(@Param('token') token: string) {
    const table = await this.table(token);
    const session = await this.db.tableSession.findFirst({
      where: { tableId: table.id }, orderBy: { id: 'desc' },
      include: { rounds: { include: { lines: { orderBy: { id: 'asc' } } } } },
    });
    if (!session) return { tableNumber: table.number, sessionOpen: false, lines: [], totalPiasters: 0 };
    const lines = session.rounds.flatMap(r => r.lines)
      .filter(l => l.status !== 'CANCELLED')
      .map(l => ({ name: l.name, qty: l.qty, unitPricePiasters: l.unitPricePiasters, options: l.optionsText ?? '' }));
    const totalPiasters = lines.reduce((n, l) => n + l.unitPricePiasters * l.qty, 0);
    return { tableNumber: table.number, sessionOpen: session.status === 'OPEN', lines, totalPiasters };
  }

  /** تقييم العميل بعد ما يتحصّل حسابه: نجمة من ٥ وملاحظة اختيارية، مرة واحدة لكل حساب. */
  @Public() @Post('menu/:token/rating') async rate(@Param('token') token: string, @Body() b: any) {
    const table = await this.table(token);
    const stars = Number(b?.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) fail('اختار تقييم من ١ لـ٥.', 'دوس على النجوم واضغط «إرسال التقييم».');
    const note = typeof b?.note === 'string' ? b.note.trim().slice(0, 300) : null;
    const session = await this.db.tableSession.findFirst({ where: { tableId: table.id }, orderBy: { id: 'desc' } });
    if (!session) fail('مفيش حساب على الترابيزة دي.', 'لو لسه هتطلب، اطلب الأول وبعد الحساب قيّم.');
    if (session.status !== 'SETTLED') fail('الحساب لسه مفتوح.', 'التقييم بعد ما الحساب يتحصّل.');
    const exists = await this.db.tableRating.findUnique({ where: { activityId_sessionId: { activityId: act(), sessionId: session.id } } });
    if (exists) fail('التقييم اتسجل خلاص.', 'شكرًا لك، تقييمك وصل.');
    const r = await this.db.tableRating.create({ data: { activityId: act(), sessionId: session.id, tableNumber: table.number,
      saleNumber: session.saleNumber ?? null, stars, note } });
    return { ok: true, stars: r.stars };
  }

  /** شكوى العميل: زرار «طلبي اتأخر» — بتظهر للكاشيير فورًا، واحدة كل دقيقتين. */
  @Public() @Post('menu/:token/complaint') async complaint(@Param('token') token: string, @Body() b: any, @Req() r: any) {
    const table = await this.table(token);
    await this.refreshLimit();
    this.guardRate(`${token}:complaint`, r?.ip ?? r?.socket?.remoteAddress);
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
  @Public() @Post('menu/:token/order') async order(@Param('token') token: string, @Body() b: any, @Req() r: any) {
    const table = await this.table(token);
    await this.refreshLimit();
    this.guardRate(token, r?.ip ?? r?.socket?.remoteAddress);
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
    let added: any;
    try {
      added = await this.dining.addLines(0, session.id, lines, 'QR', key ?? undefined);
    } catch (e: any) {
      // سباق على نفس المفتاح: طلبين بنفس clientKey دخلوا في نفس اللحظة، واحد بس اللي بيتسجل
      // (قيد unique على activityId+clientKey). التاني بيرجع نفس الطلب بدل ما يرمي خطأ سيرفر.
      if (key && String(e?.code ?? '') === 'P2002') {
        const done = await this.db.orderRound.findUnique({ where: { activityId_clientKey: { activityId: act(), clientKey: key } }, include: { lines: true, tickets: true } });
        if (done) return { ok: true, duplicate: true, tableNumber: table.number, sessionId: done.sessionId, lines: done.lines.length, tickets: done.tickets.length };
      }
      throw e;
    }
    const sent = await this.dining.send(0, session.id, added.roundId);
    return { ok: true, tableNumber: table.number, sessionId: session.id, lines: lines.length, tickets: sent.tickets, stations: sent.stations ?? [] };
  }
}
