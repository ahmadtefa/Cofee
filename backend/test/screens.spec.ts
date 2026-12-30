import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/** شاشات الويب: صفحة التشغيل بتفتح من غير تسجيل، والسكربت بيتبني، وشاشة «محتاج تأكيد» بتقرا من القائمة. */
describe('شاشات التشغيل على الويب', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "ItemOption","ItemOptionGroup","Item","Category","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    const l = await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' });
    tok = l.body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('صفحة التشغيل بتفتح بثلاث تابات، والسكربت والستايل بيتحموا من نفس السيرفر', async () => {
    const h = app.getHttpServer();
    const page = await request(h).get('/app').expect(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.text).toContain('/app/app.js');
    const js = await request(h).get('/app/app.js').expect(200);
    expect(js.text).toContain('/dining/tables');
    expect(js.text).toContain('/kitchen/tickets');
    expect(js.text).toContain('localStorage');
    const css = await request(h).get('/app/app.css').expect(200);
    expect(css.text).toContain('.grid');
    // التاب من الرابط
    expect((await request(h).get('/app?tab=kitchen').expect(200)).text).toContain('data-tab="kitchen"');
  });

  it('شاشة «أسعار وبيانات تحتاج تأكيد» بترجّع صفوف الأسعار والتقديرات من القائمة', async () => {
    const h = app.getHttpServer();
    const r = (await request(h).get('/catalog/needs-review').set(auth()).expect(200)).body;
    expect(r.counts.priceRows).toBeGreaterThan(90);
    expect(r.counts.decidedRows).toBeGreaterThan(50);
    expect(r.counts.proposedItems).toBeGreaterThan(5);
    expect(r.prices[0].costPiasters).toBeGreaterThan(0);
    expect(r.note).toContain('٣١ ديسمبر ٢٠٢٦');
    // محتاجة صلاحية
    expect((await request(h).get('/catalog/needs-review')).status).toBe(401);
  });
});
