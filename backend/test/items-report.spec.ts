import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/** تقرير الأصناف: الأكثر/الأقل مبيعًا، أعلى هامش، وأكتر هالك — من بيانات بيع وإعدام فعلية. */
jest.setTimeout(120000);

describe('تقرير الأصناف', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });
  let tea: any, water: any, cake: any;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockAlert","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    tea = (await request(h).post('/items').set(auth()).send({ name: 'شاي', pricePiasters: 1500, costPiasters: 500 })).body;
    water = (await request(h).post('/items').set(auth()).send({ name: 'مياه', pricePiasters: 500, costPiasters: 200 })).body;
    cake = (await request(h).post('/items').set(auth()).send({ name: 'تورتة', pricePiasters: 3000, costPiasters: 2400 })).body;
    for (const it of [tea, water, cake]) await request(h).post('/stock/receive').set(auth()).send({ itemId: it.id, qty: 50 }).expect(201);
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
    // شاي ×٥ ومياه ×١
    await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: tea.id, qty: 5 }], cashPiasters: 7500 }).expect(201);
    await request(h).post('/sales').set(auth()).send({ lines: [{ itemId: water.id, qty: 1 }], cashPiasters: 500 }).expect(201);
    // هالك: ٣ مياه
    await request(h).post('/stock/write-off').set(auth()).send({ itemId: water.id, qty: 3, reason: 'كسر' }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('الأكثر مبيعًا والأقل مبيعًا وأعلى هامش وأكتر هالك', async () => {
    const h = app.getHttpServer();
    const today = new Date().toISOString().slice(0, 10);
    const r = await request(h).get(`/reports/items-summary?from=${today}&to=${today}`).set(auth());
    expect(r.status).toBe(200);

    expect(r.body.topSelling[0].name).toBe('شاي');
    expect(r.body.topSelling[0].qty).toBe(5);
    expect(r.body.topSelling[0].totalPiasters).toBe(7500);
    expect(r.body.topSelling[0].profitPiasters).toBe(5000); // ٧٥٠٠ - ٥×٥٠٠

    // الأقل مبيعًا بيشمل اللي ماباعش خالص
    expect(r.body.leastSelling[0].name).toBe('تورتة');
    expect(r.body.leastSelling[0].qty).toBe(0);

    // أعلى هامش: الشاي ٦٦٪ قبل المياه ٦٠٪
    expect(r.body.highestMargin[0].name).toBe('شاي');
    expect(r.body.highestMargin[0].marginPct).toBe(67);
    expect(r.body.highestMargin[1].name).toBe('مياه');

    expect(r.body.mostWasted[0].name).toBe('مياه');
    expect(r.body.mostWasted[0].qty).toBe(3);
    expect(r.body.mostWasted[0].costPiasters).toBe(600); // ٣ × ٢٠٠
  });

  it('الفترة بتتحدد: يوم من غير حركة بيرجّع أصفار من غير أخطاء', async () => {
    const h = app.getHttpServer();
    const r = await request(h).get('/reports/items-summary?from=2020-01-01&to=2020-01-02').set(auth());
    expect(r.status).toBe(200);
    expect(r.body.topSelling.length).toBe(0);
    expect(r.body.mostWasted.length).toBe(0);
    expect(r.body.leastSelling.length).toBeGreaterThan(0); // الأصناف النشطة بكمية صفر
  });
});
