import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';
import { RESTAURANT_ITEMS, RESTAURANT_RECIPES } from '../src/catalog/catalog-data';
import { cardHost, cardPort, lanAddress } from '../src/dining/cards.controller';

/** المطعم والكافيه: الترابيزة، الحساب المفتوح، إرسال للمطبخ، خصم الوصفة، التحصيل، ومنيو الـQR. */
describe('المطعم: ترابيزات وطلبات ومطبخ ووصفات وQR', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });
  let area: any, table: any, coffee: any, bean: any, water: any;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    const l = await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' });
    tok = l.body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);

    area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area.id, number: 1, seats: 4 })).body;
    // مادة خام: بن بكيلو 600 جنيه
    bean = (await request(h).post('/items').set(auth()).send({ name: 'بن مطحون', pricePiasters: 0, costPiasters: 60000, unitType: 'WEIGHT', unit: 'كيلو', kind: 'RAW', minStock: 0 })).body;
    await request(h).post('/stock/receive').set(auth()).send({ itemId: bean.id, qty: 1000 }).expect(201);
    coffee = (await request(h).post('/items').set(auth()).send({ name: 'كابتشينو', pricePiasters: 3500, station: 'DRINKS' })).body;
    water = (await request(h).post('/items').set(auth()).send({ name: 'مياه', pricePiasters: 500, costPiasters: 200 })).body;
    await request(h).post('/stock/receive').set(auth()).send({ itemId: water.id, qty: 10 }).expect(201);
    // ١٠ جرام بن لكل كوباية
    await request(h).put(`/items/${coffee.id}/recipe`).set(auth()).send({ parts: [{ componentId: bean.id, qtyPerUnit: 10 }] }).expect(200);
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('الوصفة بتحدد تكلفة الصنف وربحه', async () => {
    const r = await request(app.getHttpServer()).get(`/items/${coffee.id}/recipe`).set(auth());
    expect(r.status).toBe(200);
    expect(r.body.costPiasters).toBe(600); // ١٠ جرام × ٦ قروش للجرام
    expect(r.body.profitPiasters).toBe(2900);
  });

  it('الحساب بيفضل مفتوح، والمخزون بيتخصم وقت الإرسال للمطبخ مش وقت الطلب', async () => {
    const h = app.getHttpServer();
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({ guests: 2 })).body;
    expect(s.status).toBe('OPEN');
    const grid = (await request(h).get('/dining/tables').set(auth())).body;
    expect(grid[0].tables[0].busy).toBe(true);

    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 2 }] }).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(1000); // لسه ما اتخصمش
    const bill1 = (await request(h).get(`/dining/sessions/${s.id}`).set(auth())).body;
    expect(bill1.totalPiasters).toBe(7000); expect(bill1.unsent).toBe(1);

    const sent = (await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({})).body;
    expect(sent.tickets).toBe(1);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(980); // ٢ × ١٠ جرام

    const cards = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body;
    expect(cards.length).toBe(1); expect(cards[0].lines[0].name).toBe('كابتشينو'); expect(cards[0].tableNumber).toBe(1);
    const counter = (await request(h).get('/kitchen/counter').set(auth())).body;
    expect(counter.drinks).toBe(1); expect(counter.total).toBe(1);

    await request(h).post(`/kitchen/tickets/${cards[0].id}/ready`).set(auth()).expect(201);
    const after = (await request(h).get('/kitchen/counter').set(auth())).body;
    expect(after.ready).toBe(1); expect(after.drinks).toBe(0);

    const sale = (await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 7000 })).body.sale;
    expect(sale.number).toBe(1); expect(sale.totalPiasters).toBe(7000);
    expect(sale.tableNumber).toBe(1); expect(sale.tableArea).toBe('الصالة');
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(980); // مش متخصم مرتين
    const closed = (await db.tableSession.findUnique({ where: { id: s.id } }))!;
    expect(closed.status).toBe('SETTLED'); expect(closed.saleNumber).toBe(1);
    const grid2 = (await request(h).get('/dining/tables').set(auth())).body;
    expect(grid2[0].tables[0].busy).toBe(false);
    const detail = (await request(h).get('/sales/1').set(auth())).body;
    expect(detail.lines[0].unitCostPiasters).toBe(600);
  });

  it('إلغاء الطلب قبل ما المطبخ يبدأ بيرجّع المواد للمخزن', async () => {
    const h = app.getHttpServer();
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    const added = (await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }, { itemId: water.id, qty: 1 }] })).body;
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({ roundId: added.roundId }).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(970);
    expect((await db.item.findUnique({ where: { id: water.id } }))!.stock).toBe(9);
    const lines = await db.orderLine.findMany({ where: { roundId: added.roundId } });
    for (const l of lines) await request(h).post(`/dining/lines/${l.id}/cancel`).set(auth()).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(980);
    expect((await db.item.findUnique({ where: { id: water.id } }))!.stock).toBe(10);
    const tickets = await db.kitchenTicket.findMany({ where: { sessionId: s.id } });
    expect(tickets.every(t => t.status === 'CANCELLED')).toBe(true);
    // الحساب الفاضي بيتلغي كله، فالترابيزة تبقى فاضية
    const cancelled = (await request(h).post(`/dining/sessions/${s.id}/cancel`).set(auth()).send({ reason: 'العميل مشي' })).body;
    expect(cancelled.status).toBe('CANCELLED');
    const grid = (await request(h).get('/dining/tables').set(auth())).body;
    expect(grid[0].tables[0].busy).toBe(false);
  });

  it('العميل بيطلب من الـQR والطلب بيروح المطبخ على طول وعلى نفس الفاتورة', async () => {
    const h = app.getHttpServer();
    const menu = (await request(h).get(`/menu/${table.token}`)).body;
    expect(menu.tableNumber).toBe(1);
    expect(JSON.stringify(menu)).not.toContain('costPiasters');
    const group = menu.groups.find((g: any) => g.items.some((i: any) => i.id === coffee.id));
    expect(group).toBeTruthy();
    const r = await request(h).post(`/menu/${table.token}/order`).send({ lines: [{ itemId: coffee.id, qty: 3, note: 'من غير سكر' }] });
    expect(r.status).toBe(201); expect(r.body.tickets).toBe(1);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(950);
    const s = await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    expect(s!.openedById).toBe(0);
    const bill = (await request(h).get(`/dining/sessions/${s!.id}`).set(auth())).body;
    expect(bill.totalPiasters).toBe(10500);
    const tickets = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body;
    const qrTicket = tickets.find((t: any) => t.sessionId === s!.id);
    expect(qrTicket.lines[0].note).toBe('من غير سكر');
    const sale = (await request(h).post(`/dining/sessions/${s!.id}/settle`).set(auth()).send({ cashPiasters: 10500 })).body.sale;
    expect(sale.totalPiasters).toBe(10500);
  });

  it('كود QR بيتغير والقديم يتوقف', async () => {
    const h = app.getHttpServer();
    const old = table.token;
    const r = (await request(h).post(`/dining/tables/${table.id}/token`).set(auth())).body;
    expect(r.token).not.toBe(old);
    await request(h).get(`/menu/${old}`).expect(404);
    await request(h).get(`/menu/${r.token}`).expect(200);
  });

  it('هالك سريع في خطوتين: صنف وكمية وخلاص', async () => {
    const h = app.getHttpServer();
    const before = (await db.item.findUnique({ where: { id: bean.id } }))!.stock;
    await request(h).post('/stock/waste').set(auth()).send({ itemId: bean.id, qty: 5 }).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(before - 5);
    const w = await db.stockMove.findFirst({ where: { itemId: bean.id, type: 'WRITE_OFF' }, orderBy: { id: 'desc' } });
    expect(w!.note).toBe('هالك');
  });

  it('تقرير الفرق بيفصل الفقد المتوقع عن الفرق غير المفسَّر', async () => {
    const h = app.getHttpServer();
    // سماحية ٢٠٪ على البن في وصفة الكابتشينو
    await request(h).put(`/items/${coffee.id}/recipe`).set(auth()).send({ parts: [{ componentId: bean.id, qtyPerUnit: 10, wastePct: 20 }] }).expect(200);
    // بيع ٥ كوبايات من الترابيزة (بيخصم ٥٠ جرام بن)
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 5 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const from = new Date(Date.now() - 3600000).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);
    const r1 = (await request(h).get(`/dining/variance?from=${from}&to=${to}`).set(auth())).body;
    const beanRow = r1.rows.find((x: any) => x.itemId === bean.id);
    expect(beanRow.allowanceQty).toBe(10); // ٥ كوبايات × ١٠ جرام × ٢٠٪
    // جرد مُرحَّل بيقول ناقص ١٥ جرام عن المتوقع
    const st = await db.stocktake.create({ data: { activityId: 1, number: 901, status: 'POSTED', createdBy: 1, postedBy: 1, postedAt: new Date(),
      lines: { create: [{ itemId: bean.id, bookQty: beanRow.theoretical, countedQty: beanRow.theoretical - 15, postedQty: -15 }] } } });
    const r2 = (await request(h).get(`/dining/variance?from=${from}&to=${to}`).set(auth())).body;
    const row2 = r2.rows.find((x: any) => x.itemId === bean.id);
    expect(row2.counted).toBe(beanRow.theoretical - 15);
    expect(row2.shortage).toBe(15);
    expect(row2.expectedLoss).toBe(10); // اللي بتغطيه السماحية
    expect(row2.unexplained).toBe(5); // الباقي غير مفسَّر
    expect(r2.stocktake.number).toBe(901);
    await db.stocktake.delete({ where: { id: st.id } });
    await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 17500 }).expect(201);
  });

  it('قفل الوردية بينبّه على الحسابات المفتوحة، وبعد التأكيد يقفل والحسابات تفضل مفتوحة', async () => {
    const h = app.getHttpServer();
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const blocked = await request(h).post('/shift/close').set(auth()).send({ countedPiasters: 0 });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('OPEN_TABLES');
    expect(blocked.body.openBills.count).toBe(1);
    const open = (await request(h).get('/dining/open-bills').set(auth())).body;
    expect(open.count).toBe(1); expect(open.totalPiasters).toBe(3500);
    const closed = await request(h).post('/shift/close').set(auth()).send({ countedPiasters: 0, confirmOpenTables: true });
    expect(closed.status).toBe(201);
    expect((await db.tableSession.findUnique({ where: { id: s.id } }))!.status).toBe('OPEN');
    // تنظيف: الحساب يتلغي عشان ما يلوّثش اختبارات تانية بتشترك في نفس القاعدة
    await request(h).post(`/dining/sessions/${s.id}/cancel`).set(auth()).send({ reason: 'تنظيف الاختبار' }).expect(201);
    // وردية جديدة للاختبارات اللي بعدها
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
  });

  it('التذكرة بتبقى قيد التحضير أول ما المحطة تفتحها، والزرار واحد جاهز', async () => {
    const h = app.getHttpServer();
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const card = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.sessionId === s.id);
    expect(card.status).toBe('NEW');
    await request(h).post(`/kitchen/tickets/${card.id}/start`).set(auth()).expect(201);
    const after = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.id === card.id);
    expect(after.status).toBe('PREPARING'); expect(after.startedAt).toBeTruthy();
    // قيد التحضير لسه محسوب على الكاشيير كطلب في المطبخ
    const counter = (await request(h).get('/kitchen/counter').set(auth())).body;
    expect(counter.waitingList.some((w: any) => w.ticketId === card.id)).toBe(true);
    await request(h).post(`/kitchen/tickets/${card.id}/ready`).set(auth()).expect(201);
    const ready = (await request(h).get('/kitchen/counter').set(auth())).body;
    expect(ready.readyList.some((w: any) => w.ticketId === card.id)).toBe(true);
    await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 3500 }).expect(201);
  });

  it('إلغاء طلب بدأ تحضيره: الكاشيير ممنوع، والمدير بسبب مكتوب وبيتسجل هالك', async () => {
    const h = app.getHttpServer();
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    const added = (await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 2 }] })).body;
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({ roundId: added.roundId }).expect(201);
    const line = (await db.orderLine.findMany({ where: { roundId: added.roundId } }))[0];
    const card = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.sessionId === s.id);
    await request(h).post(`/kitchen/tickets/${card.id}/start`).set(auth()).expect(201);
    const beansAfterSend = (await db.item.findUnique({ where: { id: bean.id } }))!.stock;

    // كاشير: ممنوع
    await request(h).post('/users').set(auth()).send({ username: 'cash2', password: 'Cash-2026!', fullName: 'كاشير تاني', role: 'CASHIER' }).expect(201);
    const cl = (await request(h).post('/auth/login').send({ username: 'cash2', password: 'Cash-2026!' })).body;
    await request(h).post('/auth/change-password').set({ Authorization: `Bearer ${cl.token}` }).send({ oldPassword: 'Cash-2026!', newPassword: 'Cash-2027!' }).expect(201);
    const cashTok = (await request(h).post('/auth/login').send({ username: 'cash2', password: 'Cash-2027!' })).body.token;
    const refused = await request(h).post(`/dining/lines/${line.id}/cancel`).set({ Authorization: `Bearer ${cashTok}` }).send({ reason: 'العميل غيّر رأيه' });
    expect(refused.status).toBe(403);
    // مدير من غير سبب: مرفوض
    await request(h).post(`/dining/lines/${line.id}/cancel`).set(auth()).send({}).expect(400);
    // مدير بسبب: ينفع، والمواد ما بترجعش للمخزن لأن الطلب اتعمل — بتتسجل هالك بالتكلفة
    await request(h).post(`/dining/lines/${line.id}/cancel`).set(auth()).send({ reason: 'العميل غيّر رأيه' }).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beansAfterSend);
    const wasted = await db.stockMove.findFirst({ where: { itemId: bean.id, type: 'WRITE_OFF' }, orderBy: { id: 'desc' } });
    expect(wasted).not.toBeNull();
    expect(wasted!.note ?? '').toContain('العميل غيّر رأيه');
    const logged = await db.auditLog.findFirst({ where: { action: 'order_cancel_after_prep' }, orderBy: { id: 'desc' } });
    expect(logged!.detail).toContain('العميل غيّر رأيه');
    await request(h).post(`/dining/sessions/${s.id}/cancel`).set(auth()).send({ reason: 'العميل غيّر رأيه' }).expect(201);
  });

  it('طلب الـQR المكرر خلال دقيقتين بيترفض', async () => {
    const h = app.getHttpServer();
    const tok = (await db.diningTable.findUnique({ where: { id: table.id } }))!.token;
    const order = { lines: [{ itemId: water.id, qty: 2 }] };
    await request(h).post(`/menu/${tok}/order`).send(order).expect(201);
    const dup = await request(h).post(`/menu/${tok}/order`).send(order);
    expect(dup.status).toBe(400);
    expect(dup.body.message).toContain('اتبعت حالًا');
    // صنف مختلف يعدي عادي
    await request(h).post(`/menu/${tok}/order`).send({ lines: [{ itemId: water.id, qty: 3 }] }).expect(201);
    const s = await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    await request(h).post(`/dining/sessions/${s!.id}/cancel`).set(auth()).send({}).expect(201);
  });

  it('مرتجع الصنف المعمول بيرجّع المواد الخام مش الصنف نفسه', async () => {
    const h = app.getHttpServer();
    const beans = (await db.item.findUnique({ where: { id: bean.id } }))!.stock;
    const coffeeStock = (await db.item.findUnique({ where: { id: coffee.id } }))!.stock;
    const sale = (await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: coffee.id, qty: 4 }], cashPiasters: 14000 })).body;
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beans - 40);
    await request(h).post(`/sales/${sale.number}/return`).set(auth()).send({}).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beans);
    expect((await db.item.findUnique({ where: { id: coffee.id } }))!.stock).toBe(coffeeStock);
  });

  it('الخدمة سطر مستقل ومقفولة افتراضيًا، والضريبة بتتحسب بعدها', async () => {
    const h = app.getHttpServer();
    const plain = (await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: coffee.id, qty: 2 }], cashPiasters: 7000 })).body;
    expect(plain.servicePiasters).toBe(0); expect(plain.totalPiasters).toBe(7000);
    await request(h).put('/settings').set(auth()).send({ servicePct: '12' }).expect(200);
    const withService = (await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: coffee.id, qty: 2 }], cashPiasters: 7840 })).body;
    expect(withService.servicePiasters).toBe(840); // ١٢٪ من ٧٠٠٠
    expect(withService.totalPiasters).toBe(7840);
    await request(h).put('/settings').set(auth()).send({ servicePct: '0' }).expect(200);
    const after = (await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }], cashPiasters: 3500 })).body;
    expect(after.servicePiasters).toBe(0);
  });

  it('تقرير تذاكر اللعب منفصل عن الأكل والمشروبات', async () => {
    const h = app.getHttpServer();
    const ticket = (await request(h).post('/items').set(auth()).send({ name: 'تذكرة لعب', pricePiasters: 2000, kind: 'PLAY_TICKET' })).body;
    await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: ticket.id, qty: 3 }], cashPiasters: 6000 }).expect(201);
    await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }], cashPiasters: 3500 }).expect(201);
    const from = new Date(Date.now() - 3600000).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);
    const r = (await request(h).get(`/reports/play-tickets?from=${from}&to=${to}`).set(auth())).body;
    expect(r.totalQty).toBe(3); expect(r.totalPiasters).toBe(6000);
    expect(r.items[0].name).toBe('تذكرة لعب');
  });

  it('تحذير التأخير بيطلع على وقت تجهيز القسم، وبيروح لما يتعلم جاهز', async () => {
    const h = app.getHttpServer();
    await request(h).put('/settings').set(auth()).send({ prepMinutesDrinks: '10', prepMinutesKitchen: '15' }).expect(200);
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const card = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.sessionId === s.id);
    await request(h).post(`/kitchen/tickets/${card.id}/start`).set(auth()).expect(201);
    // نرجّع وقت البداية ٢٥ دقيقة لورا: عدّى الـ١٠ دقايق بتاعة المشروبات
    await db.kitchenTicket.update({ where: { id: card.id }, data: { startedAt: new Date(Date.now() - 25 * 60000) } });
    const late = (await request(h).get('/kitchen/late').set(auth())).body;
    const mine = late.tickets.find((t: any) => t.ticketId === card.id);
    expect(mine).toBeTruthy(); expect(mine.limit).toBe(10); expect(mine.lateBy).toBe(15);
    const counter = (await request(h).get('/kitchen/counter').set(auth())).body;
    expect(counter.late).toBeGreaterThan(0);
    await request(h).post(`/kitchen/tickets/${card.id}/ready`).set(auth()).expect(201);
    const after = (await request(h).get('/kitchen/late').set(auth())).body;
    expect(after.tickets.some((t: any) => t.ticketId === card.id)).toBe(false);
    await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 3500 }).expect(201);
  });

  it('شكوى العميل بتوصل للكاشيير فورًا، واحدة كل دقيقتين، وبتتقفل بوقت الحل', async () => {
    const h = app.getHttpServer();
    const tok = (await db.diningTable.findUnique({ where: { id: table.id } }))!.token;
    await request(h).post(`/menu/${tok}/order`).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    const st = (await request(h).get(`/menu/${tok}/status`)).body;
    expect(st.stages.registered).toBe(true); expect(st.expectedMinutes).toBeGreaterThan(0);
    const c = await request(h).post(`/menu/${tok}/complaint`).send({ reason: 'الطلب اتأخر' });

    expect(c.status).toBe(201); expect(c.body.tableNumber).toBe(1); expect(c.body.complaints).toBe(1);
    const again = await request(h).post(`/menu/${tok}/complaint`).send({});
    expect(again.status).toBe(400); expect(again.body.message).toContain('وصلت خلاص');
    const list = (await request(h).get('/kitchen/complaints').set(auth())).body;
    expect(list.some((x: any) => x.id === c.body.complaintId)).toBe(true);
    await request(h).post(`/kitchen/complaints/${c.body.complaintId}/resolve`).set(auth()).expect(201);
    const after = (await request(h).get('/kitchen/complaints').set(auth())).body;
    expect(after.some((x: any) => x.id === c.body.complaintId)).toBe(false);
    const logged = await db.orderComplaint.findUnique({ where: { id: c.body.complaintId } });
    expect(logged!.resolvedAt).toBeTruthy(); expect(logged!.reason).toBe('الطلب اتأخر');
    const s = await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    await request(h).post(`/dining/sessions/${s!.id}/cancel`).set(auth()).send({}).expect(201);
  });

  it('التسليم ممنوع قبل «جاهز»، وفتح نفس الترابيزة من تاني بيقول على حساب مين', async () => {
    const h = app.getHttpServer();
    // الترابيزة تبدأ فاضية
    for (const old of await db.tableSession.findMany({ where: { tableId: table.id, status: 'OPEN' } }))
      await request(h).post(`/dining/sessions/${old.id}/cancel`).set(auth()).send({}).expect(201);
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    const twice = await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({});
    expect(twice.status).toBe(400);
    expect(twice.body.message).toContain(`مفتوحة على حساب رقم ${s.id}`);
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const card = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.sessionId === s.id);
    const early = await request(h).post(`/kitchen/tickets/${card.id}/served`).set(auth()).send({});
    expect(early.status).toBe(400); expect(early.body.message).toContain('جاهز');
    await request(h).post(`/kitchen/tickets/${card.id}/ready`).set(auth()).expect(201);
    await request(h).post(`/kitchen/tickets/${card.id}/served`).set(auth()).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 3500 }).expect(201);
  });

  it('مرتجع فاتورة ترابيزة بيرجّع المواد، وكل إلغاء بيتسجل في سجل العمليات', async () => {
    const h = app.getHttpServer();
    const beans = (await db.item.findUnique({ where: { id: bean.id } }))!.stock;
    for (const old of await db.tableSession.findMany({ where: { tableId: table.id, status: 'OPEN' } }))
      await request(h).post(`/dining/sessions/${old.id}/cancel`).set(auth()).send({}).expect(201);
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    const added = (await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 3 }] })).body;
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({ roundId: added.roundId }).expect(201);
    const line = (await db.orderLine.findMany({ where: { roundId: added.roundId } }))[0];
    // إلغاء قبل الإرسال بيتسجل بردك في السجل
    await request(h).post(`/dining/lines/${line.id}/cancel`).set(auth()).send({}).expect(201);
    const logged = await db.auditLog.findFirst({ where: { action: 'order_cancel' }, orderBy: { id: 'desc' } });
    expect(logged).toBeTruthy(); expect(logged!.ref).toBe(String(line.id));
    // طلب تاني على نفس الحساب، والتحصيل، وبعدها مرتجع الفاتورة يرجّع المواد
    const added2 = (await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 2 }] })).body;
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({ roundId: added2.roundId }).expect(201);
    const sale = (await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 7000 })).body.sale;
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beans - 20);
    await request(h).post(`/sales/${sale.number}/return`).set(auth()).send({}).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beans);
  });

  it('مفتاح الإرسال بيمنع تكرار طلب العميل حتى لو اتبعت مرتين ورا بعض', async () => {
    const h = app.getHttpServer();
    for (const old of await db.tableSession.findMany({ where: { tableId: table.id, status: 'OPEN' } }))
      await request(h).post(`/dining/sessions/${old.id}/cancel`).set(auth()).send({}).expect(201);
    const tok = (await db.diningTable.findUnique({ where: { id: table.id } }))!.token;
    const beans = (await db.item.findUnique({ where: { id: bean.id } }))!.stock;
    const body = { clientKey: 'order-key-1', lines: [{ itemId: coffee.id, qty: 2 }] };
    const first = await request(h).post(`/menu/${tok}/order`).send(body);
    expect(first.status).toBe(201); expect(first.body.tickets).toBe(1);
    const second = await request(h).post(`/menu/${tok}/order`).send(body);
    expect(second.status).toBe(201); expect(second.body.duplicate).toBe(true);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beans - 20); // خصم مرة واحدة
    const rounds = await db.orderRound.count({ where: { clientKey: 'order-key-1' } });
    expect(rounds).toBe(1);
    const sess = await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    await request(h).post(`/dining/sessions/${sess!.id}/cancel`).set(auth()).send({}).expect(201);
  });

  it('الهالك: منع التكرار، وحد اعتماد للمدير بسبب مكتوب', async () => {
    const h = app.getHttpServer();
    const beans = (await db.item.findUnique({ where: { id: bean.id } }))!.stock;
    await request(h).post('/stock/waste').set(auth()).send({ itemId: bean.id, qty: 3, reason: 'بايظ' }).expect(201);
    const dup = await request(h).post('/stock/waste').set(auth()).send({ itemId: bean.id, qty: 3 });
    expect(dup.status).toBe(400); expect(dup.body.message).toContain('اتسجل حالًا');
    // نفس الصنف بكمية مختلفة يعدي
    await request(h).post('/stock/waste').set(auth()).send({ itemId: bean.id, qty: 4 }).expect(201);
    // حد الاعتماد: ١٠ جنيه، والهالك ٦٠ جرام = ٣٦ جنيه → محتاج سبب (المستخدم هنا مدير)
    await request(h).put('/settings').set(auth()).send({ wasteApprovalAbove: '1000' }).expect(200);
    const noReason = await request(h).post('/stock/waste').set(auth()).send({ itemId: bean.id, qty: 60 });
    expect(noReason.status).toBe(400); expect(noReason.body.message).toContain('سبب');
    await request(h).post('/stock/waste').set(auth()).send({ itemId: bean.id, qty: 60, reason: 'كيس اتقطع' }).expect(201);
    const logged = await db.auditLog.findFirst({ where: { action: 'waste' }, orderBy: { id: 'desc' } });
    expect(logged!.detail).toContain('كيس اتقطع');
    await request(h).put('/settings').set(auth()).send({ wasteApprovalAbove: '0' }).expect(200);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(beans - 3 - 4 - 60);
  });

  it('فرق جرد كبير بيطلع تحذير قبل الترحيل، والتأكيد بيمرّره', async () => {
    const h = app.getHttpServer();
    await request(h).put('/settings').set(auth()).send({ stocktakeVarianceWarnPct: '5' }).expect(200);
    // صنف نضيف عشان الفرق يبقى معروف
    const sugar = (await request(h).post('/items').set(auth()).send({ name: 'سكر جرد', pricePiasters: 100, costPiasters: 1000, unitType: 'WEIGHT', unit: 'كيلو' })).body;
    await request(h).post('/stock/receive').set(auth()).send({ itemId: sugar.id, qty: 1000 }).expect(201);
    const draft = (await request(h).post('/stocktakes').set(auth()).send({ note: 'جرد اختبار' })).body;
    // ناقص ١٠٠ جرام من ١٠٠٠ = ١٠٪ → فوق ٥٪
    await request(h).post(`/stocktakes/${draft.number}/lines`).set(auth()).send({ itemId: sugar.id, countedQty: 900 }).expect(201);
    const blocked = await request(h).post(`/stocktakes/${draft.number}/post`).set(auth()).send({});
    expect(blocked.status).toBe(409); expect(blocked.body.message).toContain('فرق الجرد');
    await request(h).post(`/stocktakes/${draft.number}/post`).set(auth()).send({ confirm: true }).expect(201);
  });

  it('رجوع للمطبخ: الكابتن رجّع الطلب فيرجع قيد التحضير من غير أثر مالي', async () => {
    const h = app.getHttpServer();
    for (const old of await db.tableSession.findMany({ where: { tableId: table.id, status: 'OPEN' } }))
      await request(h).post(`/dining/sessions/${old.id}/cancel`).set(auth()).send({}).expect(201);
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const card = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.sessionId === s.id);
    await request(h).post(`/kitchen/tickets/${card.id}/ready`).set(auth()).expect(201);
    await request(h).post(`/kitchen/tickets/${card.id}/back`).set(auth()).expect(201);
    const again = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body.find((t: any) => t.id === card.id);
    expect(again.status).toBe('PREPARING'); expect(again.readyAt).toBeNull();
    const logged = await db.auditLog.findFirst({ where: { action: 'kitchen_back' }, orderBy: { id: 'desc' } });
    expect(logged).toBeTruthy();
    await request(h).post(`/dining/sessions/${s.id}/cancel`).set(auth()).send({ reason: 'تنظيف الاختبار' }).expect(201);
  });

  it('صفحة منيو العميل بتفتح من الـQR، وكروت الترابيزات فيها QR الطلب وQR الواي فاي', async () => {
    const h = app.getHttpServer();
    const tok = (await db.diningTable.findUnique({ where: { id: table.id } }))!.token;
    const page = await request(h).get(`/m/${tok}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('المنيو');
    expect((await request(h).get('/m/app.js')).status).toBe(200);
    expect((await request(h).get('/m/app.css')).status).toBe(200);
    // الواي فاي: حفظ وقراءة
    const saved = (await request(h).post('/dining/wifi').set(auth()).send({ ssid: 'Cafe-Guest', pass: 'pass1234', auth: 'WPA' })).body;
    expect(saved.payload).toBe('WIFI:T:WPA;S:Cafe-Guest;P:pass1234;;');
    expect((await request(h).get('/dining/wifi').set(auth())).body.ssid).toBe('Cafe-Guest');
    // الكروت: محتاجة مفتاح الشاشة، وفيه QR للطلب وللواي فاي
    const noKey = await request(h).get('/cards');
    expect([400, 403]).toContain(noKey.status);
    // مفتاح الشاشة (زي ما شاشة العرض بتعمله) هو اللي بيحمي صفحة الكروت
    await db.setting.upsert({ where: { key: 'displayKey:1' }, create: { key: 'displayKey:1', value: 'cards-key-1' }, update: { value: 'cards-key-1' } });
    const key = 'cards-key-1';
    const cards = await request(h).get(`/cards?k=${key}`);
    expect(cards.status).toBe(200);
    expect(cards.text).toContain('data-cards');
    // الصفحة لازم تتقفل صح: data-shop="..." — علامة قفل غلط بتخلي المتصفح ياكل الـ<script>
    // اللي بعدها، فالصفحة تطلع من غير ولا كارت ولا QR (وده اللي حصل فعلًا).
    expect(/data-shop="[^"]*">/.test(cards.text)).toBe(true);
    expect(cards.text).toContain('<script src="/cards/qr.js"></script>');
    expect(cards.text).toContain('Cafe-Guest');
    expect(cards.text).toContain(`/m/${tok}`);
    expect((await request(h).get('/cards/qr.js')).status).toBe(200);

    // الكارت بيتطبع من جهاز السيرفر نفسه، وساعتها الـHost بيبقى localhost — والموبايل مش بيوصله.
    // العنوان اللي في الـQR لازم يبقى عنوان الشبكة الداخلية.
    const fake = (address: string) => ({ eth0: [{ address, family: 'IPv4', internal: false }] }) as any;
    expect(lanAddress(fake('192.168.1.7'))).toBe('192.168.1.7');
    expect(cardHost('localhost:3200', fake('192.168.1.7'))).toBe('192.168.1.7');
    expect(cardHost('127.0.0.1:3200', fake('10.0.0.5'))).toBe('10.0.0.5');
    expect(cardHost('192.168.1.7:3200', fake('10.0.0.5'))).toBe('192.168.1.7');
    expect(cardHost('localhost:3200', {})).toBe('localhost'); // مفيش شبكة: بنسيب اللي إحنا عليه
    expect(cardPort('localhost:3200', 'http')).toBe('3200');
    expect(cardPort('localhost:3201', 'https')).toBe('3200'); // الكارت http دايماً: من غير تحذير شهادة
    // صفحة الكروت لما تتفتح من السيرفر نفسه: الكارت جواه عنوان شبكة مش localhost
    await db.setting.upsert({ where: { key: 'displayKey:1' }, create: { key: 'displayKey:1', value: key }, update: { value: key } });
    const fromServer = await request(h).get(`/cards?k=${key}`).set('Host', 'localhost:3200');
    expect(fromServer.status).toBe(200);
    const lan = lanAddress();
    if (lan) expect(fromServer.text).not.toContain('http://localhost:3200/m/');
    // لينك الكروت اللي التطبيق بيفتحه: فيه مفتاح الشاشة وبيرجّع عدد الترابيزات
    const link = (await request(h).get('/dining/cards-link').set(auth())).body;
    expect(link.url).toContain('/cards?k=');
    expect(link.tables).toBeGreaterThan(0);
    expect([401, 403]).toContain((await request(h).get('/dining/cards-link')).status);
  });

  it('القائمة الجاهزة بتنزل بوصفات بالجرامات، والتحويل صح، والتحميل التاني مش بيكرر', async () => {
    const h = app.getHttpServer();
    const seeded = (await request(h).post('/catalog/seed').set(auth()).send({ template: 'RESTAURANT' })).body;
    expect(seeded.raw).toBeGreaterThan(20); expect(seeded.items).toBeGreaterThan(20); expect(seeded.recipes).toBeGreaterThan(15);
    // الأسماء الإنجليزية: كل صنف له مقابل واضح، ومفيش اسم متكرر ولا فاضي في اللي مكتوب
    const ens = RESTAURANT_ITEMS.map(i => i.nameEn ?? '').filter(Boolean);
    expect(ens.length).toBe(RESTAURANT_ITEMS.length);
    expect(new Set(ens).size).toBe(ens.length);
    expect(ens.every(e => /[A-Za-z]/.test(e) && e.trim() === e)).toBe(true);
    // والأسماء وصلت الأصناف نفسها في قاعدة البيانات (والمنيو بيقرا منها)
    const lat = (await request(h).get('/items').set(auth())).body.find((i: any) => i.name === 'لاتيه');
    expect(lat.nameEn).toBe('Latte');
    const again = (await request(h).post('/catalog/seed').set(auth()).send({ template: 'RESTAURANT' })).body;
    expect(again.items).toBe(0); expect(again.raw).toBe(0); expect(again.recipes).toBe(0);
    // الكابتشينو: ٨ جم بن (٦٠ جنيه/كجم) + ١٢٠ مل لبن (٣٥ جنيه/لتر) + كوب = ١٠٥٠ قرش
    const H = auth();
    const items = (await request(h).get('/items?q=لاتيه').set(H)).body;
    const cap = items.find((i: any) => i.name === 'لاتيه');
    const recipe = (await request(h).get(`/items/${cap.id}/recipe`).set(H)).body;
    // التكلفة والجرامات من ملف القائمة المولّد (docs/catalog.json)
    const catItem = RESTAURANT_ITEMS.find(i => i.name === 'لاتيه')!;
    expect(recipe.costPiasters).toBe(catItem.costPiasters);
    expect(recipe.profitPiasters).toBe(catItem.pricePiasters - catItem.costPiasters);
    expect(recipe.parts.length).toBe(RESTAURANT_RECIPES.find(r => r.item === 'لاتيه')!.parts.length);
    // بيع كابتشينو بيخصم ٨ جم بن و١٢٠ مل لبن وكوب واحد
    const byName = async (name: string) => (await request(h).get(`/items?q=${encodeURIComponent(name)}`).set(H)).body.find((i: any) => i.name === name);
    const coffee = await byName('بن مطحون إسبريسو');
    const milk = await byName('لبن كامل الدسم');
    const cup = await byName('كوب ورقي ١٢ أونصة');
    for (const [it, qty] of [[coffee, 1000], [milk, 1000], [cup, 10]] as any[])
      await request(h).post('/stock/receive').set(H).send({ itemId: it.id, qty }).expect(201);
    const before = {
      coffee: (await db.item.findUnique({ where: { id: coffee.id } }))!.stock,
      milk: (await db.item.findUnique({ where: { id: milk.id } }))!.stock,
      cup: (await db.item.findUnique({ where: { id: cup.id } }))!.stock,
    };
    await request(h).post('/shift/open').set(H).send({ floatPiasters: 0 }); // لو فيه وردية مفتوحة بالفعل بيسيبها
    const saleRes = await request(h).post('/sales').set(H).send({ lines: [{ itemId: cap.id, qty: 2 }], cashPiasters: catItem.pricePiasters * 2 });
    expect(saleRes.status).toBe(201);
    expect((await db.item.findUnique({ where: { id: coffee.id } }))!.stock).toBe(before.coffee - 16);
    expect((await db.item.findUnique({ where: { id: milk.id } }))!.stock).toBe(before.milk - 360); // ٢ × ١٨٠ مل
    expect((await db.item.findUnique({ where: { id: cup.id } }))!.stock).toBe(before.cup - 2);
  });

  it('خيارات الصنف: السكر إجباري بافتراضي، الإضافات بتزوّد السعر، وبتظهر في تذكرة البار', async () => {
    const h = app.getHttpServer();
    const latte = (await request(h).get('/items?q=لاتيه').set(auth())).body.find((i: any) => i.name === 'لاتيه');
    const saved = (await request(h).put(`/items/${latte.id}/options`).set(auth()).send({ groups: [
      { name: 'السكر', required: true, options: [{ name: 'بدون' }, { name: 'قليل' }, { name: 'عادي', isDefault: true }, { name: 'زيادة' }] },
      { name: 'الحليب', options: [{ name: 'عادي', isDefault: true }, { name: 'لايت', priceDeltaPiasters: 200 }, { name: 'بدون' }] },
    ] })).body;
    expect(saved.groups.length).toBe(2);
    const sugar = saved.groups.find((g: any) => g.name === 'السكر');
    const milk = saved.groups.find((g: any) => g.name === 'الحليب');
    expect(sugar.required).toBe(true);
    const extra = sugar.options.find((o: any) => o.name === 'زيادة');
    const light = milk.options.find((o: any) => o.name === 'لايت');

    // من غير ما يختار: الافتراضي بيتطبق
    const tok = (await db.diningTable.findUnique({ where: { id: table.id } }))!.token;
    for (const old of await db.tableSession.findMany({ where: { tableId: table.id, status: 'OPEN' } }))
      await request(h).post(`/dining/sessions/${old.id}/cancel`).set(auth()).send({}).expect(201);
    await request(h).post(`/menu/${tok}/order`).send({ clientKey: 'opt-1', lines: [{ itemId: latte.id, qty: 1 }] }).expect(201);
    let sess = await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } });
    let line = (await db.orderLine.findFirst({ where: { round: { sessionId: sess!.id } } }))!;
    expect(line.optionsText).toBe('عادي، عادي');
    expect(line.unitPricePiasters).toBe(latte.pricePiasters);

    // باختيار زيادة + لايت: السعر بيزيد ٢٠٠، والتذكرة بتوري الاختيارات
    await request(h).post(`/menu/${tok}/order`).send({ clientKey: 'opt-2', lines: [{ itemId: latte.id, qty: 1, options: [extra.id, light.id] }] }).expect(201);
    line = (await db.orderLine.findFirst({ where: { round: { sessionId: sess!.id } }, orderBy: { id: 'desc' } }))!;
    expect(line.unitPricePiasters).toBe(latte.pricePiasters + 200);
    expect(line.optionsText).toBe('زيادة، لايت');
    const cards = (await request(h).get('/kitchen/tickets?station=DRINKS').set(auth())).body;
    const mine = cards.filter((t: any) => t.sessionId === sess!.id);
    expect(mine.some((t: any) => t.lines.some((l: any) => l.options === 'زيادة، لايت'))).toBe(true);

    // مجموعة إجبارية من غير افتراضي: الطلب بيترفض لو ما اختارش
    const juice = (await request(h).post('/items').set(auth()).send({ name: 'عصير تجربة', pricePiasters: 3000, station: 'DRINKS' })).body;
    await request(h).put(`/items/${juice.id}/options`).set(auth()).send({ groups: [{ name: 'الحجم', required: true, options: [{ name: 'وسط' }, { name: 'كبير', priceDeltaPiasters: 500 }] }] }).expect(400);
    await request(h).put(`/items/${juice.id}/options`).set(auth()).send({ groups: [{ name: 'الحجم', required: true, options: [{ name: 'وسط', isDefault: true }, { name: 'كبير', priceDeltaPiasters: 500 }] }] }).expect(200);
    await request(h).post(`/dining/sessions/${sess!.id}/lines`).set(auth()).send({ lines: [{ itemId: juice.id, qty: 1 }] }).expect(201);
    await request(h).post(`/dining/sessions/${sess!.id}/cancel`).set(auth()).send({}).expect(201);
  });

  it('عدد الترابيزات بيتحدد للقسم: زيادة بتولّد مرقمة، ونقص بيوقف اللي فوق ويسيب اللي عليها حساب', async () => {
    const h = app.getHttpServer();
    const area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'التراس' })).body;
    // ١٠ ترابيزات مرقمة جوه القسم
    const made = (await request(h).post(`/dining/areas/${area.id}/tables-count`).set(auth()).send({ count: 10 })).body;
    expect(made.created).toBe(10);
    expect(made.tables.length).toBe(10);
    expect(made.tables.every((t: any) => t.number > 0)).toBe(true);
    // فتح حساب على أعلى ترابيزة، وبعدين تقليل العدد لـ٦
    const top = made.tables.slice().sort((a: any, b: any) => b.number - a.number)[0];
    const session = (await request(h).post(`/dining/tables/${top.id}/open`).set(auth()).send({})).body;
    const shrunk = (await request(h).post(`/dining/areas/${area.id}/tables-count`).set(auth()).send({ count: 6 })).body;
    expect(shrunk.tables.length).toBe(6);
    expect(shrunk.keptOpen).toContain(top.number);
    expect((await db.diningTable.findUnique({ where: { id: top.id } }))!.active).toBe(true);
    // ترقيم على المكان كله: الأرقام بتكمل بعد آخر رقم في كل الأقسام
    const venue = (await request(h).post(`/dining/areas/${area.id}/tables-count`).set(auth()).send({ count: 8, numbering: 'VENUE' })).body;
    const numbers = venue.tables.map((t: any) => t.number);
    expect(new Set(numbers).size).toBe(numbers.length);
    await request(h).post(`/dining/sessions/${session.id}/cancel`).set(auth()).send({}).expect(201);
  });
});
