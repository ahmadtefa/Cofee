import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';
import { RESTAURANT_ITEMS, RESTAURANT_RAW } from '../src/catalog/catalog-data';

/**
 * «الأصناف فاضية» عند أحمد (١ يناير): الشاشة بتقرا /items وبترجع صفر.
 *
 * السبب: نسخة قديمة كانت بتكتب علامة `catalogSeeded:<id>` **قبل** التحميل. لو التحميل
 * فشل ساعتها، العلامة فضلت، وكل نسخة بعد كده بتقول «اتحمّل قبل كده» — والمنيو يفضل
 * فاضي للأبد على الجهاز ده، مهما اتعمل upgrade. العلامة القديمة قيمتها '1'، والجديدة
 * `2:<عدد الأصناف>`، فالفرق بين «تحميل فشل» و«صاحب المحل مسحهم بنفسه» بقى معروف.
 */
describe('ready menu: an old "already loaded" flag does not leave the shop empty', () => {
  let app: INestApplication, db: PrismaService, h: any, owner = '', act = 0;
  const A = (t: string) => ({ Authorization: `Bearer ${t}` });
  const A1 = (t: string) => ({ Authorization: `Bearer ${t}`, 'x-activity': String(act) });
  const total = RESTAURANT_ITEMS.length + RESTAURANT_RAW.length;
  const key = () => `catalogSeeded:${act}`;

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
    act = (await request(h).get('/activities').set(A(owner))).body.current;
  });
  afterAll(async () => { await app.close(); });

  it('علامة قديمة «1» ونشاط بدون ولا صنف: القايمة بتنزل تاني والشاشة بتلاقيها', async () => {
    // نفس حالة الجهاز اللي عند أحمد: العلامة موجودة، والأصناف صفر
    await db.setting.deleteMany({ where: { key: key() } });
    await db.setting.create({ data: { key: key(), value: '1' } });
    expect(await db.item.count({ where: { activityId: act } })).toBe(0);

    const r = await request(h).get('/items').set(A1(owner)).expect(200);
    expect(r.body.length).toBe(total);
    expect(await db.item.count({ where: { activityId: act } })).toBe(total);
    // العلامة اتكتبت بالشكل الجديد بعد التحميل الناجح
    expect((await db.setting.findUnique({ where: { key: key() } }))!.value).toBe(`2:${total}`);
  });

  it('بعد التحميل الناجح، مسح الأصناف قرار صاحب المحل ومش بنرجّعها', async () => {
    await db.recipeComponent.deleteMany({ where: { activityId: act } });
    await db.itemOption.deleteMany({ where: { activityId: act } });
    await db.itemOptionGroup.deleteMany({ where: { activityId: act } });
    await db.itemUnit.deleteMany({ where: { activityId: act } });
    await db.item.deleteMany({ where: { activityId: act } });

    const r = await request(h).get('/items').set(A1(owner)).expect(200);
    expect(r.body.length).toBe(0);
    expect(await db.item.count({ where: { activityId: act } })).toBe(0);
  });
});
