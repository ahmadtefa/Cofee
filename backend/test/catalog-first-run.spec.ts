import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';
import { RESTAURANT_ITEMS, RESTAURANT_RAW } from '../src/catalog/catalog-data';

/**
 * المنيو الجاهز أول تشغيل (أحمد، ١ يناير: «فين الأصناف الجاهزة اللي قولتلك حطها»).
 *
 * البرنامج لازم ييجي جاهز: أول ما نشاط يفتح وفاضي، قائمة المطعم والكافيه بتتحمّل لوحدها —
 * مرة واحدة بس، ومن غير ما تلمس أي صنف أدخله صاحب المحل.
 */
describe('ready restaurant menu loads by itself on first run', () => {
  let app: INestApplication, db: PrismaService, h: any, owner = '', firstAct = 0;
  const A = (t: string) => ({ Authorization: `Bearer ${t}` });
  // النشاط لازم يبقى في الهيدر: البرنامج بيفصل بيانات كل نشاط، والطلب من غير نشاط بيترفض
  const A1 = (t: string) => ({ Authorization: `Bearer ${t}`, 'x-activity': String(firstAct) });
  const total = RESTAURANT_ITEMS.length + RESTAURANT_RAW.length;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    db = app.get(PrismaService);
    h = app.getHttpServer();
    await db.$executeRawUnsafe('TRUNCATE "RecipeComponent","ItemOption","ItemOptionGroup","ItemUnit","Item","Category","Setting","Activity","AuditLog","PartyEntry","SaleLine","Sale","StockMove","Shift","Party","Counter","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const l = await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' }).expect(201);
    if (l.body.mustChangePassword) await request(h).post('/auth/change-password').set(A(l.body.token)).send({ oldPassword: 'admin1234', newPassword: 'admin1234x' }).expect(201);
    owner = (await request(h).post('/auth/login').send({ username: 'admin', password: l.body.mustChangePassword ? 'admin1234x' : 'admin1234' })).body.token;
    firstAct = (await request(h).get('/activities').set(A(owner))).body.current;
  });
  afterAll(async () => { await app.close(); });

  it('أول قراءة للأصناف بتحمّل القائمة الجاهزة لوحدها، ومرة واحدة بس', async () => {
    const first = await request(h).get('/items').set(A1(owner)).expect(200);
    expect(first.body.length).toBe(total);
    expect(await db.item.count({ where: { activityId: firstAct } })).toBe(total);
    expect(await db.recipeComponent.count()).toBeGreaterThan(0);

    const second = await request(h).get('/items').set(A1(owner)).expect(200);
    expect(second.body.length).toBe(total);
    expect(await db.item.count({ where: { activityId: firstAct } })).toBe(total);
  });

  it('نشاط جديد بياخد القائمة من غير ما حد يقرا الأصناف', async () => {
    const created = await request(h).post('/activities').set(A(owner)).send({ name: 'فرع تاني' }).expect(201);
    const id = created.body.activity.id as number;
    expect(await db.item.count({ where: { activityId: id } })).toBe(total);
  });

  it('لو صاحب المحل مسح كل الأصناف، القائمة ما ترجعش لوحدها تاني', async () => {
    // بنمسح الوصفات والخيارات الأول: الأصناف مربوطة بيها، والمسح المباشر بيرفضه المفتاح الأجنبي
    await db.recipeComponent.deleteMany({ where: { activityId: firstAct } });
    await db.itemOption.deleteMany({ where: { activityId: firstAct } });
    await db.itemOptionGroup.deleteMany({ where: { activityId: firstAct } });
    await db.itemUnit.deleteMany({ where: { activityId: firstAct } });
    await db.item.deleteMany({ where: { activityId: firstAct } });
    await request(h).get('/items').set(A1(owner)).expect(200);
    expect(await db.item.count({ where: { activityId: firstAct } })).toBe(0);
  });
});
