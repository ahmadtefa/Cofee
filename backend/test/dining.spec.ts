import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/** المطعم والكافيه: الترابيزة، الحساب المفتوح، إرسال للمطبخ، خصم الوصفة، التحصيل، ومنيو الـQR. */
describe('المطعم: ترابيزات وطلبات ومطبخ ووصفات وQR', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });
  let area: any, table: any, coffee: any, bean: any, water: any;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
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
  });
});
