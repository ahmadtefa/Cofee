# -*- coding: utf-8 -*-
"""يبني من ملفات البيانات: docs/catalog.json + ملفين مراجعة بالعربي + كود التحميل في الـbackend."""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cat_materials import MATERIALS
from cat_items_drinks import DRINKS
from cat_items_food import FOOD
from cat_options import GROUPS
from cat_waste import WASTE
from cat_names_en import NAMES_EN

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
BACK = os.path.join(ROOT, 'backend', 'src', 'catalog')
CODE_AR = {'R': 'مذكور في المرجع', 'C': 'محسوب بالقسمة من المرجع', 'D': 'كان «قيمة تتحدد» — حددته أنا', 'N': 'مش في المرجع — مقترح من عرف السوق'}

MAT = {}
for name, base, pack, cost_egp, note in MATERIALS:
    if name in MAT:
        raise SystemExit(f'مادة مكررة: {name}')
    if base in ('g', 'ml') and pack != 1000:
        raise SystemExit(f'وحدة شراء غير قياسية: {name} pack={pack}')
    unit_label = {'g': 'كجم', 'ml': 'لتر', 'pc': 'قطعة'}[base]
    cost = round(cost_egp * 100)  # قروش لكل وحدة شراء
    MAT[name] = dict(name=name, base=base, pack=pack, unitLabel=unit_label, costPiasters=cost,
                     costPerBase=cost / pack, note=note, weeklyNet=0.0, weeklyBuy=0.0)

def waste_of(mat):
    return WASTE.get(mat, (0, 0, 'بدون'))

ITEMS = []
seen = set()
for name, section, station, price, daily, comps, groups in DRINKS + FOOD:
    if name in seen:
        raise SystemExit(f'صنف مكرر: {name}')
    seen.add(name)
    # دمج أي مكوّن مكرر في نفس الصنف (زي المية اللي بتتكرر في عجينة وحشو البيتزا): كمية واحدة والكود الأقوى
    prio = {'R': 0, 'C': 1, 'D': 2, 'N': 3}
    merged = {}
    for mat, qty, code in comps:
        if mat in merged:
            q0, c0 = merged[mat]
            merged[mat] = (q0 + qty, code if prio[code] < prio[c0] else c0)
        else:
            merged[mat] = (qty, code)
    rows, cost_total = [], 0.0
    for mat, (qty, code) in merged.items():
        if mat not in MAT:
            raise SystemExit(f'مادة مش موجودة في القائمة: «{mat}» في صنف «{name}»')
        p, c, wsrc = waste_of(mat)
        m = MAT[mat]
        cost = m['costPerBase'] * qty
        cost_total += cost
        need_net = qty
        need_buy = qty / ((1 - p) * (1 - c)) if (p or c) else qty
        m['weeklyNet'] += need_net * daily * 7
        m['weeklyBuy'] += need_buy * daily * 7
        rows.append(dict(material=mat, qty=qty, code=code, wastePrepPct=round(p * 100), wasteCookPct=round(c * 100),
                         wasteStatus=wsrc, costPiasters=round(cost), needBuy=round(need_buy, 1)))
    for g in groups:
        if g not in GROUPS:
            raise SystemExit(f'مجموعة اختيار مش موجودة: {g}')
    kind = 'PLAY_TICKET' if section == 'تذاكر لعب' else 'SOLD'
    ITEMS.append(dict(name=name, nameEn=NAMES_EN.get(name, ''), section=section, station=station, kind=kind, pricePiasters=round(price * 100),
                      dailyQty=daily, costPiasters=round(cost_total), components=rows, groups=groups,
                      profitPiasters=round(price * 100) - round(cost_total)))

# مخزون افتتاحي = استهلاك أسبوع بالشراء (مع الهالك)، مقرّب لفوق على عدد صحيح من وحدات الشراء
for m in MAT.values():
    if m['base'] == 'pc':
        units = math.ceil(m['weeklyBuy'])
        m['openingUnits'] = max(units, 5)
        m['openingStock'] = m['openingUnits']
    else:
        units = math.ceil(m['weeklyBuy'] / m['pack'])
        m['openingUnits'] = max(units, 1)
        m['openingStock'] = m['openingUnits'] * m['pack']
    m['weeklyNet'] = round(m['weeklyNet'], 1)
    m['weeklyBuy'] = round(m['weeklyBuy'], 1)

CATEGORIES = []
for it in ITEMS:
    if it['section'] not in CATEGORIES:
        CATEGORIES.append(it['section'])
CATEGORIES.append('مواد خام')

out = dict(generated='docs/catalog.json', categories=CATEGORIES,
           materials=[MAT[k] for k in MAT], items=ITEMS,
           options={k: dict(name=v[0], required=v[1], multiple=v[2],
                            options=[dict(name=o[0], deltaPiasters=o[1] * 100, isDefault=o[2]) for o in v[3]])
                    for k, v in GROUPS.items()})
json.dump(out, open(os.path.join(DOCS, 'catalog.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# ===================== ملف المراجعة =====================
L = []
L.append('# قائمة المطعم والكافيه — مرجع المراجعة (نسخة ١)\n')
L.append('الملف ده مرجع بشري لكل صنف: مكوّناته، الجرامات، التكلفة، السعر، والهامش، ومن فين جاء كل رقم.\n')
L.append('**مفيش حاجة هنا اتحمّلت في النظام لسه.** أي رقم مش من ملف الوصفات اللي بعتّه متعلّم إنه مقترح، وموجود في ملف «محتاج مراجعة».\n')
L.append('\n## معنى الأكواد\n')
for k, v in CODE_AR.items():
    L.append(f'- **{k}** — {v}')
L.append('\n## ملخص\n')
tot_items = len(ITEMS)
avg = sum((it['profitPiasters'] / it['pricePiasters'] * 100) for it in ITEMS if it['pricePiasters']) / len([i for i in ITEMS if i['pricePiasters']])
L.append(f'- عدد الأصناف: **{tot_items}** — المواد الخام: **{len(MAT)}** — مجموعات الاختيار: **{len(GROUPS)}**')
L.append(f'- متوسط هامش الربح: **{avg:.0f}%**')
nR = sum(1 for it in ITEMS for c in it['components'] if c['code'] in ('R', 'C'))
nD = sum(1 for it in ITEMS for c in it['components'] if c['code'] == 'D')
nN = sum(1 for it in ITEMS for c in it['components'] if c['code'] == 'N')
L.append(f'- سطور المكوّنات: **{nR + nD + nN}** — من المرجع: **{nR}** — «قيمة تتحدد» حددتها: **{nD}** — مقترح من عرف السوق: **{nN}**')
L.append('\n## جدول الأصناف\n')
L.append('| القسم | الصنف | السعر | التكلفة | الربح | الهامش | حالة الوصفة |')
L.append('|---|---|---|---|---|---|---|')
for it in ITEMS:
    st = 'كلها من المرجع' if all(c['code'] in ('R', 'C') for c in it['components']) else ('مقترحة كلها' if all(c['code'] == 'N' for c in it['components']) else 'فيها أرقام حددتها')
    if not it['components']:
        st = 'من غير وصفة'
    L.append(f"| {it['section']} | {it['name']} | {it['pricePiasters']/100:.0f} | {it['costPiasters']/100:.2f} | {it['profitPiasters']/100:.2f} | "
             f"{it['profitPiasters']/it['pricePiasters']*100:.0f}% | {st} |")
L.append('\n## تفصيل كل صنف\n')
for it in ITEMS:
    L.append(f"### {it['name']} — {it['section']}\n")
    L.append(f"السعر **{it['pricePiasters']/100:.0f} ج** · التكلفة **{it['costPiasters']/100:.2f} ج** · الربح **{it['profitPiasters']/100:.2f} ج** · الهامش **{it['profitPiasters']/it['pricePiasters']*100:.0f}%** · المحطة **{it['station']}**\n")
    if it['components']:
        L.append('| المكوّن | الكمية | الهالك (تجهيز/طهي) | التكلفة | المصدر |')
        L.append('|---|---|---|---|---|')
        for c in it['components']:
            w = f"{c['wastePrepPct']}% / {c['wasteCookPct']}%" if (c['wastePrepPct'] or c['wasteCookPct']) else '—'
            L.append(f"| {c['material']} | {c['qty']:g} | {w} | {c['costPiasters']/100:.2f} ج | {CODE_AR[c['code']]} |")
    else:
        L.append('من غير وصفة (تذكرة لعب: بتتسجل في الدخل من غير خصم مخزون).')
    if it['groups']:
        L.append('\nاختيارات: ' + ' · '.join(f"{GROUPS[g][0]}" + (' (إلزامي)' if GROUPS[g][1] else '') for g in it['groups']))
    L.append('')
L.append('\n## المواد الخام (وحدات الشراء والتكاليف والمخزون الافتتاحي)\n')
L.append('| المادة | وحدة الشراء | سعر الوحدة | استهلاك أسبوع (صافي) | استهلاك أسبوع (بالشراء مع الهالك) | مخزون افتتاحي |')
L.append('|---|---|---|---|---|---|')
for m in MAT.values():
    L.append(f"| {m['name']} | {m['unitLabel']} | {m['costPiasters']/100:.2f} ج | {m['weeklyNet']:g} | {m['weeklyBuy']:g} | {m['openingUnits']} {m['unitLabel']} |")
L.append('\n> المخزون الافتتاحي محسوب على متوسط بيع يومي مقدّر لكل صنف × ٧ أيام، ومعاه الهالك، ومقرّب لفوق على وحدات شراء كاملة. يتعدّل من شاشة المخزون في أي وقت.')

L.append('\n## قواعد الحساب اللي ماشية عليها القائمة\n')
L.append('المراجعة المستقلة v1.3 سألت عن أساس الوزن وتكرار الهالك، وده اللي القائمة بتعمل بيه:\n')
L.append('1. **كل كمية في الوصفة = صافي المقدّم للعميل (EP).** الخصم من المخزون بالكمية دي بالظبط، من غير أي زيادة هالك.')
L.append('2. **الهالك بيتطبق مرة واحدة** على حساب كمية الشراء والسماحية: كمية الشراء = الصافي ÷ (١−فقد تجهيز) ÷ (١−فقد طهي). فمفيش فقد متحسب مرتين.')
L.append('3. **فقد التجهيز وفقد الطهي منفصلين لكل مكوّن**، والنسبة المركّبة في المرجع (دجاج كامل، صدور بالعظم) اتقسمت لنسبتين بحيث الناتج المركّب يطابق نسبة المرجع: ١−(١−تجهيز)×(١−طهي).')
L.append('4. **الصوص بيتكلف مرة واحدة**: صوص السلطة الطبقة اتحسب من مكوناته (زيت وخل وعصير مركز وثوم وسبانخ)، وسطر «صوص سبانخ ٢٩.٦ مل» الجاهز ما دخلش، عشان مايتحسبش مرتين.')
L.append('5. **الهامش على سعر البيع الصافي** قبل الخدمة والضريبة. الخدمة افتراضي ٠٪، فلما تتحدد نسبة خدمة أو ضريبة، هامش الأصناف هيتحسب على الصافي بعدهم.')
L.append('6. **المخزون بالوحدة الأساسية**: المادة الموزونة بالجرام والسائلة بالمل، ووحدة الشراء للعرض بس (كجم/لتر/قطعة).')
L.append('7. **التقريب**: التكلفة بتتحسب بأرقام كاملة وبعدين تتقرب لأقرب قرش، والجرامات بتتعرض زي ما هي من المرجع من غير تقريب إضافي.')

open(os.path.join(DOCS, 'CATALOG-REVIEW-AR.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')

# ===================== ملف محتاج مراجعة =====================
N = []
N.append('# محتاج مراجعة — قائمة المطعم والكافيه (نسخة ١)\n')
N.append('كل سطر هنا رقم أنا اقترحته ومحتاج تأكيدك. الأرقام المؤكدة من ملفك مش هنا.\n')
N.append('\n## ١) أسعار المواد الخام — كلها تقدير سوق\n')
N.append('مفيش سعر مادة خام جاء من ملفك، فكل الأسعار دي تقدير سوق مصري وقت الإعداد. صحّح اللي تعرفه:\n')
N.append('| المادة | وحدة الشراء | السعر المقترح | ملاحظة |')
N.append('|---|---|---|---|')
for m in MAT.values():
    N.append(f"| {m['name']} | {m['unitLabel']} | {m['costPiasters']/100:.2f} ج | {m['note'] or '—'} |")
N.append('\n## ٢) «قيمة تتحدد» — حددتها أنا من عرف السوق\n')
N.append('الملف المرجعي كان بيقول «قيمة تتحدد» في السطور دي، وأنا حطيت الرقم المقترح:\n')
N.append('| الصنف | المكوّن | الكمية المقترحة |')
N.append('|---|---|---|')
for it in ITEMS:
    for c in it['components']:
        if c['code'] == 'D':
            N.append(f"| {it['name']} | {c['material']} | {c['qty']:g} |")
N.append('\n## ٣) أصناف ومكوّنات مش في المرجع خالص\n')
N.append('الأصناف دي مش موجودة في ملفك، فوصفاتها كلها من عرف السوق (نسبة الهامش فيها مقترحة كمان):\n')
for it in ITEMS:
    if it['components'] and all(c['code'] == 'N' for c in it['components']):
        N.append(f"- **{it['name']}** ({it['section']}) — {it['pricePiasters']/100:.0f} ج، تكلفة {it['costPiasters']/100:.2f} ج")
N.append('\n## ٤) نسب الهالك اللي ملهاش مصدر\n')
N.append('نسب الهالك الجاية من ورقة الهالك في ملفك (USDA / NJ) مش موجودة هنا. الباقي تقديري:\n')
N.append('| المادة | فقد تجهيز | فقد طهي | المصدر |')
N.append('|---|---|---|---|')
for name, (p, c, src) in WASTE.items():
    if src == 'مقترح':
        N.append(f"| {name} | {round(p*100)}% | {round(c*100)}% | مقترح — محتاج قياس |")
N.append('\n## ٥) أصناف المرجع اللي مش دخلت القائمة زي ما هي\n')
N.append('- **صوصات المرجع** (كاتشب ملعقة ١٧ جم، عبوة فردية ١٠ مل، مايونيز ملعقة ١٣ جم): دخلت كأصناف زيادة على الطلب (كاتشب زيادة / مايونيز زيادة) بسعر ٥ ج. لو عايزهم بأسعار تانية أو مجانًا، قول.')
N.append('- **المرجع بيقيس بعض الخضار بالمل** (بصل أخضر ٥.٦ مل، توت بري ١٧.٢ مل): حوّلتها جرام ١:١ زي ما هي. التوت البري بالوزن الحقيقي أقل (حوالي ١٠ جم). قول لو تحب أعدّلها.')
N.append('- **المرجع مفيهوش خبز ولا تغليف**: أضفت الخبز والأكواب والأغطية والشاليمو والعلب والمناديل بأسعار تقديرية، لأن كل صنف بياخدها فعليًا.')
N.append('\n## ٦) متوسط البيع اليومي\n')
N.append('المخزون الافتتاحي مبني على متوسط بيع يومي مقدّر لكل صنف (من ٥ لـ٦٠ وحدة في اليوم). لو عايز مخزون أكبر أو أصغر، الرقم ده هو اللي يتعدل.')
N.append('\n## ٧) قرارات محتاجة رأيك\n')
N.append('1. **السكر في الوصفة**: السكر محسوب في وصفة المشروبات بمقدار ثابت، واختيار «بدون سكر» مش بيقلل الخصم من المخزون. تحب الخصم يتغيّر مع الاختيار؟')
N.append('2. **اللبن النباتي** (+١٠ ج) مضاف كاختيار في القهوة. عايزه فعلًا ولا نشيله؟')
N.append('3. **الحجم الكبير** (+٧ ج للمشروبات، +٤٠ ج للبيتزا) — الزيادة دي مقترحة، وبتحتاج مقادير أكبر في الوصفة كمان. تحب أضبطها؟')
N.append('4. **تذاكر اللعب** (٣٠/٦٠/٩٠ دقيقة بـ٣٠/٥٠/٧٠ ج) من غير مخزون. لو ليها تكلفة تشغيل (كهرباء/صيانة) نقدر نحسبها.')
N.append('5. **أسعار البيع** كلها مقترحة على مستوى السوق — عايز تشوف هامش معيّن لكل قسم بدل الأرقام دي؟')

N.append('\n## ٨) نقاط من المراجعة المستقلة v1.3 (٣٠ ديسمبر)\n')
N.append('المراجعة سألت ١٢ سؤال وحددت ١١ مدخل ناقص. دي إجابات القائمة، والباقي محتاج قرارك:\n')
N.append('| # | النقطة | اللي عملته | محتاج منك |')
N.append('|---|---|---|---|')
N.append('| س١ | الكميات EP ولا AP؟ | اعتبرت كل كمية في الوصفة **صافي (EP)**، والهالك بيتطبق مرة واحدة على الشراء والسماحية. مفيش تكرار. | تأكيد إن ده صح لصنف العجين والدجاج. |')
N.append('| س٢ | منتج الشاي ووزن الكيس | ٢ جم لكل كيس زي المرجع. | المراجعة نبهت إن ٢ جم وزن العبوة الكيسية نفسها مش الشاي لوحده. لو الشاي الصافي ١.٨ جم، أعدّل. |')
N.append('| س٣ | الإسبريسو ٧ ولا ٩ جم | ٧ جم (الحد الأدنى) والشوتين ١٤ جم. | لو ماكينتك بتستخدم ٩ جم للشوت، أعدّلها. |')
N.append('| س٤ | خميرة عجينة نابولي ١.٥ ولا ١ جم | ٠.١٦ جم للقرص، محسوبة من ١.٥ جم للدفعة زي المرجع. | المصدر نفسه متعارض. أي رقم أعتمده؟ |')
N.append('| س٥ | نسبة تخفيف العصير | «١ إلى ٣ أجزاء ماء» زي المرجع، وطلع ٦٠ مل مركز + ٢٤٠ مل ماء للكوب. | تأكيد إن المركز عندك بنفس التركيز. |')
N.append('| س٦ | مكونات صلبة مقاسة بالمل | حوّلت ١:١ لجرام (بصل أخضر ٥.٦ جم، توت بري ١٧.٢ جم، بقدونس مجفف ٤.٧ جم). | التوت البري بالوزن الحقيقي نحو ١٠ جم. أعدّله؟ |')
N.append('| س٧ | نسبة ٠.٦٣ للحم التشاك | استخدمتها كفقد طهي (٣٧٪) على وزن جاهز للطهي. | لو الوزن المشترى بالعظم، لازم فقد تجهيز كمان. |')
N.append('| س١٠ | باقي دفعة العجين ٧٦.٥ جم | بتتحسب هالك عجين في تقرير الفرق، مش بتتوزع على الأقراص. | تأكيد. |')
N.append('| س١١ | حصص الكاتشب ٥٣ ولا ٥٣.٣٥ | مش مؤثرة: الكاتشب دخل كصنف زيادة ١٧ جم بسعر ٥ ج. | — |')
N.append('| س١٢ | أساس حصة الدجاج الباربكيو | **ده اللي غيّرته:** المرجع بيقول ٢٢٢.٣ جم نيء بالعظم، وأنا كنت كاتبه صدور بدون عظم. رجّعته دجاج كامل بالعظم زي المرجع. | الناتج المطبوخ نحو ٨٠ جم لحم بس. لو الطبق المفروض أكبر، قول الحجم الصح. |')
N.append('| ن٤ | أحجام الحصص | حددت حجم لكل طبق (مثال: أرز ١٥٠ جم، بطاطس ٢٥٠ جم، لحم البرجر ١٥٢.٧ جم نيء). | شوف الجدول وقول اللي عايزه أكبر أو أصغر. |')
N.append('| ن٥ | أحجام الأكواب | كوب ورقي ٨ و١٢ أونصة، وكوب شفاف ١٦ أونصة للعصائر. | لو عندك مقاسات تانية، أعدّلها. |')
N.append('| خ٢ | حصة الدجاج ٣ أساسات في صف واحد | حليتها بإن الحصة بالوزن المشترى (AP) بالعظم، والتكلفة على نفس الأساس، والمطبوخ نتيجة مش أساس. | تأكيد. |')

open(os.path.join(DOCS, 'CATALOG-NEEDS-REVIEW-AR.md'), 'w', encoding='utf-8').write('\n'.join(N) + '\n')

# ===================== كود التحميل =====================
def q(s):
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"

T = []
T.append('/**')
T.append(' * قائمة المطعم والكافيه — مولّدة من docs/catalog.json (scripts/build_catalog.py).')
T.append(' * ما تعدّلش الملف ده بإيدك: عدّل الملفات في scripts/ وشغّل السكريبت تاني.')
T.append(' *')
T.append(' * الوحدات: المادة الموزونة أو السائلة بتتخزن بالجرام/المل (الكيلو واللتر = ١٠٠٠)، والقطعة بالقطعة.')
T.append(' * وصفة الصنف بالوحدة الأساسية للمادة، والهالك مقسوم فقد تجهيز وفقد طهي (نسبة لكل مكوّن).')
T.append(' */')
T.append('')
T.append("export interface SeedRaw { name: string; unit: string; weight: boolean; costPiasters: number; category: string; packBase: number; openingStock: number }")
T.append("export interface SeedItem { name: string; nameEn?: string; pricePiasters: number; costPiasters: number; category: string; station: 'KITCHEN' | 'DRINKS' | 'NONE'; kind?: 'SOLD' | 'PLAY_TICKET' }")
T.append("export interface SeedRecipe { item: string; parts: { component: string; qtyPerUnit: number; wastePct: number; wastePrepPct: number; wasteCookPct: number; basis: 'R' | 'C' | 'D' | 'N' }[] }")
T.append("export interface SeedOptionGroup { item: string; group: string; name: string; required: boolean; multiple: boolean; options: { name: string; priceDeltaPiasters: number; isDefault: boolean }[] }")
T.append('')
T.append(f'export const RESTAURANT_CATEGORIES = [{", ".join(q(c) for c in CATEGORIES)}];')
T.append('')
T.append('/** المواد الخام: التكلفة على وحدة الشراء، والمخزون الافتتاحي بالوحدة الأساسية. */')
T.append('export const RESTAURANT_RAW: SeedRaw[] = [')
for m in MAT.values():
    T.append(f"  {{ name: {q(m['name'])}, unit: {q(m['unitLabel'])}, weight: {str(m['base'] != 'pc').lower()}, costPiasters: {m['costPiasters']}, category: 'مواد خام', packBase: {m['pack']}, openingStock: {m['openingStock']} }},")
T.append('];')
T.append('')
T.append('/** أصناف البيع، وتكلفتها محسوبة من الوصفة. */')
T.append('export const RESTAURANT_ITEMS: SeedItem[] = [')
for it in ITEMS:
    kind = f", kind: {q(it['kind'])}" if it['kind'] != 'SOLD' else ''
    name_en = f", nameEn: {q(it['nameEn'])}" if it.get('nameEn') else ''
    T.append(f"  {{ name: {q(it['name'])}, pricePiasters: {it['pricePiasters']}, costPiasters: {it['costPiasters']}, category: {q(it['section'])}, station: {q(it['station'])}{kind}{name_en} }},")
T.append('];')
T.append('')
T.append('/** الوصفات: الكمية بالوحدة الأساسية للمادة، والهالك نسبة مئوية. */')
T.append('export const RESTAURANT_RECIPES: SeedRecipe[] = [')
for it in ITEMS:
    if not it['components']:
        continue
    parts = ', '.join("{{ component: {}, qtyPerUnit: {:g}, wastePct: {}, wastePrepPct: {}, wasteCookPct: {}, basis: {} }}".format(
        q(c['material']), c['qty'],
        round((1 + c['wastePrepPct'] / 100) * (1 + c['wasteCookPct'] / 100) * 100 - 100),
        c['wastePrepPct'], c['wasteCookPct'], q(c['code'])) for c in it['components'])
    T.append(f"  {{ item: {q(it['name'])}, parts: [{parts}] }},")
T.append('];')
T.append('')
T.append('/** مجموعات الاختيار: السكر واللبن والحجم ونوع العيش ودرجة السواء والإضافات. */')
T.append('export const RESTAURANT_OPTIONS: SeedOptionGroup[] = [')
for it in ITEMS:
    for g in it['groups']:
        name, required, multiple, opts = GROUPS[g]
        os_ = ', '.join(f"{{ name: {q(o[0])}, priceDeltaPiasters: {o[1] * 100}, isDefault: {str(o[2]).lower()} }}" for o in opts)
        T.append(f"  {{ item: {q(it['name'])}, group: {q(g)}, name: {q(name)}, required: {str(required).lower()}, multiple: {str(multiple).lower()}, options: [{os_}] }},")
T.append('];')
open(os.path.join(BACK, 'catalog-data.ts'), 'w', encoding='utf-8').write('\n'.join(T) + '\n')

print(f'items={len(ITEMS)} materials={len(MAT)} optionGroups={sum(len(i["groups"]) for i in ITEMS)}')
print(f'avg margin={avg:.1f}%  component rows={nR+nD+nN} (ref {nR}, decided {nD}, proposed {nN})')
worst = sorted(ITEMS, key=lambda i: i['profitPiasters'] / i['pricePiasters'])[:5]
print('lowest margins:', [(i['name'], round(i['profitPiasters'] / i['pricePiasters'] * 100)) for i in worst])
