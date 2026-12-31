import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/**
 * شاشة العميل: «شوف حسابي» (الإجمالي للعميل هو بس، في أي وقت، من غير موافقة حد)
 * وتقييم بعد الحساب (نجمة من ٥، مرة واحدة، وبيتعرض للمدير).
 */
jest.setTimeout(120000);

describe('شاشة العميل: الحساب والتقييم', () => {
  let app: INestApplication, db: PrismaService, tok = '', token = '', tea: any, table: any;
  const auth = () => ({ Authorization: `Bearer ${tok}` });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "TableRating","StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockAlert","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    const area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area.id, number: 3, seats: 4 })).body;
    token = table.token;
    tea = (await request(h).post('/items').set(auth()).send({ name: 'شاي', pricePiasters: 1500, station: 'DRINKS' })).body;
    await request(h).post('/stock/receive').set(auth()).send({ itemId: tea.id, qty: 20 }).expect(201);
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('«شوف حسابي» بيوري الإجمالي والسطور من غير أي موافقة، وطلب تاني بيتضاف على نفس الحساب', async () => {
    const h = app.getHttpServer();
    // طلب أول من شاشة العميل
    await request(h).post(`/menu/${token}/order`).send({ lines: [{ itemId: tea.id, qty: 2 }], clientKey: 'c1' }).expect(201);
    const bill1 = (await request(h).get(`/menu/${token}/bill`)).body;
    expect(bill1.totalPiasters).toBe(3000);
    expect(bill1.lines[0].name).toBe('شاي');

    // طلب إضافي على نفس الحساب
    await request(h).post(`/menu/${token}/order`).send({ lines: [{ itemId: tea.id, qty: 1 }], clientKey: 'c2' }).expect(201);
    const bill2 = (await request(h).get(`/menu/${token}/bill`)).body;
    expect(bill2.totalPiasters).toBe(4500);
    expect(await db.tableSession.count({ where: { tableId: table.id } })).toBe(1);
    // وحساب الكاشيير على نفس الترابيزة هو نفسه
    const session = (await db.tableSession.findFirst({ where: { tableId: table.id } }))!;
    const cashierBill = (await request(h).get(`/dining/sessions/${session.id}`).set(auth())).body;
    expect(cashierBill.totalPiasters).toBe(4500);
  });

  it('التقييم بعد الحساب بس، مرة واحدة، وبيتعرض للمدير', async () => {
    const h = app.getHttpServer();
    const session = (await db.tableSession.findFirst({ where: { tableId: table.id } }))!;
    // قبل التحصيل: مرفوض
    const early = await request(h).post(`/menu/${token}/rating`).send({ stars: 5 });
    expect(early.status).toBe(400);

    await request(h).post(`/dining/sessions/${session.id}/settle`).set(auth()).send({ cashPiasters: 4500 }).expect(201);

    const st = (await request(h).get(`/menu/${token}/status`)).body;
    expect(st.settled).toBe(true);
    expect(st.rated).toBe(false);

    await request(h).post(`/menu/${token}/rating`).send({ stars: 4, note: 'الأكل حلو' }).expect(201);
    const again = await request(h).post(`/menu/${token}/rating`).send({ stars: 1 });
    expect(again.status).toBe(400); // تقييم واحد لكل حساب

    const st2 = (await request(h).get(`/menu/${token}/status`)).body;
    expect(st2.rated).toBe(true);

    const today = new Date().toISOString().slice(0, 10);
    const report = (await request(h).get(`/dining/ratings?from=${today}&to=${today}`).set(auth())).body;
    expect(report.count).toBe(1);
    expect(report.average).toBe(4);
    expect(report.rows[0].tableNumber).toBe(3);
    expect(report.rows[0].note).toBe('الأكل حلو');
  });
});
