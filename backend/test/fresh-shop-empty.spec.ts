import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma.service';
import { RESTAURANT_ITEMS, RESTAURANT_RAW } from '../src/catalog/catalog-data';

/**
 * A shop straight out of the installer opens with its own ready menu and nothing else:
 * no customers, no suppliers, no invoices, no shifts, no balances, no shortage warnings.
 *
 * The owner's report was a home screen with 162 items to order and six-figure balances
 * on a till he had just installed. The ready menu is the one thing a new restaurant
 * should find already there (أحمد، ١ يناير: «فين الأصناف الجاهزة اللى قولتلك حطها») —
 * it is not demo data: no sale, no customer, no money and no stock movement comes with it.
 */
describe('a brand-new shop opens with the ready menu and nothing else', () => {
  let app: INestApplication, db: PrismaService, tok = '', act = 0;
  const h = () => app.getHttpServer();
  const auth = () => ({ Authorization: `Bearer ${tok}`, 'x-activity': String(act) });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    // the state of a shop straight out of the installer: no shop data of any kind
    // "Setting" لازم تكون في القايمة: مفتاح catalogSeeded:<id> لو فضل من تست تاني،
    // البرنامج بيفتكر إنه حمّل المنيو قبل كده ومش بينزّله تاني — والمحل بيقعد فاضي.
    await db.$executeRawUnsafe(`TRUNCATE "StockMove","StockAlert","SaleLine","Sale","Shift","Item","Category",
      "PartyEntry","Party","PurchaseLine","Purchase","CompanyItem","CompanyCustomer","KayanItem","Activity","Counter","Setting"
      RESTART IDENTITY CASCADE`);
    await db.user.updateMany({ where: { username: 'admin' }, data: { passwordHash: await bcrypt.hash('admin1234', 10), mustChangePassword: false } });
    tok = (await request(h()).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    act = (await request(h()).get('/activities').set({ Authorization: `Bearer ${tok}` })).body.current;
  });
  afterAll(async () => { await app.close(); });

  const menuTotal = RESTAURANT_ITEMS.length + RESTAURANT_RAW.length;

  it('the database holds no customers, suppliers or invoices at all', async () => {
    expect(await db.party.count()).toBe(0);
    expect(await db.sale.count()).toBe(0);
    expect(await db.purchase.count()).toBe(0);
    expect(await db.stockAlert.count()).toBe(0);
  });

  it('the menu is there, and every money card on the home screen reads zero', async () => {
    // الأصناف هي الحاجة الوحيدة اللي بتيجي مع البرنامج: منيو المطعم الجاهز
    const items = await request(h()).get('/items').set(auth());
    expect(items.status).toBe(200);
    expect(items.body.length).toBe(menuTotal);
    expect(items.body.every((i: any) => ['SOLD', 'RAW', 'PLAY_TICKET'].includes(i.kind))).toBe(true);
    expect(items.body.some((i: any) => i.kind === 'SOLD')).toBe(true);
    expect(items.body.some((i: any) => i.kind === 'RAW')).toBe(true);

    const parties = await request(h()).get('/parties').set(auth());
    expect(parties.status).toBe(200); expect(parties.body).toEqual([]);

    // «فلوس عند العملاء» and «فلوس علينا للموردين»
    const bal = await request(h()).get('/parties/balances').set(auth());
    expect(bal.status).toBe(200);
    expect(bal.body.receivablesPiasters).toBe(0);
    expect(bal.body.payablesPiasters).toBe(0);
    expect(bal.body.rows).toEqual([]);

    // «أصناف محتاجة طلب»: no item can need ordering before the shop has any
    const alerts = await request(h()).get('/alerts').set(auth());
    expect(alerts.status).toBe(200); expect(alerts.body.count).toBe(0); expect(alerts.body.rows).toEqual([]);

    // «مبيعات النهارده» and «عدد الفواتير»
    const daily = await request(h()).get('/reports/daily').set(auth());
    expect(daily.status).toBe(200); expect(daily.body.count).toBe(0); expect(daily.body.totalPiasters).toBe(0);

    const sales = await request(h()).get('/sales').set(auth());
    expect(sales.status).toBe(200); expect(sales.body).toEqual([]);

    // no shift is open either: the first screen asks the owner to open one, not to close one
    const shift = await request(h()).get('/shift').set(auth());
    expect(shift.status).toBe(200);
    expect(shift.body?.id ?? null).toBeNull();
  });

  it('an item that never entered stock is not counted as needing an order', async () => {
    // a catalogue copied from the office (or typed by hand) sits at zero stock and has no movement:
    // that is not a shortage, and a new shop must not open on a warning list
    await request(h()).post('/items').set(auth()).send({ name: 'صنف لسه ما دخلش المخزن', pricePiasters: 1000 }).expect(201);
    const alerts = await request(h()).get('/alerts').set(auth());
    expect(alerts.body.count).toBe(0);
    expect((await request(h()).get('/items').set(auth())).body.length).toBe(menuTotal + 1);
  });
});
