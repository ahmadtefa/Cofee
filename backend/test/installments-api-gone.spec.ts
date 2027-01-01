import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/**
 * برنامج المطعم كله كاش: التقسيط اتشال من البرنامج (أحمد، ١ يناير).
 *
 * اللي بيتأكد هنا: مسارات الأقساط مش موجودة في الـAPI خالص (٤٠٤)، والبيع العادي شغال زي ما هو.
 * جدول الأقساط وكود حساب التقسيط في sales.service سايبينهم زي ما هم: شيلهم بيكسر ترحيل البيانات
 * والنسخ الاحتياطي عند أي حد عنده بيانات قديمة، ومش بيوصلهم حد من البرنامج.
 */
describe('installments API is gone', () => {
  let app: INestApplication, db: PrismaService, h: any, owner = '', itemId = 0;
  const A = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    db = app.get(PrismaService);
    h = app.getHttpServer();
    await db.$executeRawUnsafe('TRUNCATE "Installment","InstallmentPlan","AuditLog","PartyEntry","SaleLine","Sale","StockMove","Shift","Item","Party","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const l = await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' }).expect(201);
    if (l.body.mustChangePassword) await request(h).post('/auth/change-password').set(A(l.body.token)).send({ oldPassword: 'admin1234', newPassword: 'admin1234x' }).expect(201);
    owner = (await request(h).post('/auth/login').send({ username: 'admin', password: l.body.mustChangePassword ? 'admin1234x' : 'admin1234' })).body.token;
    itemId = (await request(h).post('/items').set(A(owner)).send({ name: 'كوباية شاي', pricePiasters: 1500, costPiasters: 500 })).body.id;
    await request(h).post('/stock/receive').set(A(owner)).send({ itemId, qty: 50 }).expect(201);
    await request(h).post('/shift/open').set(A(owner)).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('كل مسارات التقسيط بترجع 404', async () => {
    for (const [method, path] of [
      ['get', '/installments'],
      ['get', '/installments/overdue'],
      ['get', '/installments?partyId=1'],
      ['post', '/installments/1/pay'],
      ['post', '/installments/plans'],
    ] as const) {
      const r = await (request(h) as any)[method](path).set(A(owner));
      expect({ path, status: r.status }).toEqual({ path, status: 404 });
    }
  });

  it('البيع الكاش شغال عادي من غير أي مسار أقساط', async () => {
    const sale = await request(h).post('/sales').set(A(owner)).send({
      lines: [{ itemId, qty: 2 }], cashPiasters: 3000,
    }).expect(201);
    expect(sale.body.totalPiasters).toBe(3000);
    const plans = await db.installmentPlan.count();
    expect(plans).toBe(0);
  });

  it('حتى لو الطلب جاي فيه تقسيط، البرنامج ما بيعملش خطة أقساط', async () => {
    // كود حساب سعر التقسيط لسه في sales.service (شيله بيكسر بيانات قديمة)، بس مفيش شاشة
    // ولا مسار بيوصله. الطلب ده بيثبت إن البيع بيفضل بيع عادي ومفيش خطة بتتكتب.
    const sale = await request(h).post('/sales').set(A(owner)).send({
      lines: [{ itemId, qty: 1, priceList: 'INSTALMENT' }], installmentMonths: 6, cashPiasters: 1500,
    });
    // السيرفر بيرفض الطلب برسالة مفهومة بدل ما يعمل خطة أقساط في برنامج كاش
    expect(sale.status).toBe(400);
    expect(JSON.stringify(sale.body)).toContain('التقسيط');
    expect(await db.installmentPlan.count()).toBe(0);
    expect(await db.installment.count()).toBe(0);
    // والقراءة من مسار الأقساط لسه ٤٠٤
    await request(h).get('/installments?partyId=1').set(A(owner)).expect(404);
  });
});
