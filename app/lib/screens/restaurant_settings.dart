import 'package:flutter/material.dart';
import '../api.dart';
import '../theme.dart';
import 'ui.dart';


/// إعدادات المطعم في شاشة واحدة: أوقات التجهيز لكل قسم، سماحية الهالك، الخدمة والضريبة،
/// واي فاي المكان، وعدد الترابيزات لكل قسم.
class RestaurantSettingsScreen extends StatefulWidget {
  const RestaurantSettingsScreen({super.key, required this.api});
  static const double minPageWidth = 420;
  final Api api;
  @override
  State<RestaurantSettingsScreen> createState() => _RestaurantSettingsScreenState();
}

class _RestaurantSettingsScreenState extends State<RestaurantSettingsScreen> {
  final kitchenMin = TextEditingController();
  final drinksMin = TextEditingController();
  final wastePct = TextEditingController();      // نسبة هالك المطبخ
  final wasteBarPct = TextEditingController();   // نسبة هالك البار
  final servicePct = TextEditingController();
  final vatPct = TextEditingController();
  final wifiSsid = TextEditingController();
  final wifiPass = TextEditingController();
  final Map<int, TextEditingController> tables = {};
  List<dynamic> areas = [];
  bool vatRegistered = false;
  bool loading = true;
  bool saving = false;
  String? error;
  String? saved;

  @override
  void initState() { super.initState(); _load(); }

  @override
  void dispose() {
    for (final c in [kitchenMin, drinksMin, wastePct, wasteBarPct, servicePct, vatPct, wifiSsid, wifiPass, ...tables.values]) { c.dispose(); }
    super.dispose();
  }

  /// أقسام المكان كما بيرجّعها السيرفر فعلًا: قايمة، كل قسم فيها {id, name, tables} و«tables» رقم.
  /// بنقبل كمان الشكل اللي ملفوف في مفتاح (areas/items/rows) عشان أي تغيير في الرد ما يخليش القسم يطلع فاضي.
  static List<Map<String, dynamic>> areasOf(dynamic raw) {
    dynamic list = raw;
    if (raw is Map) list = raw['areas'] ?? raw['items'] ?? raw['rows'] ?? const [];
    if (list is! List) return const [];
    return [for (final a in list) if (a is Map) Map<String, dynamic>.from(a)];
  }

  /// عدد ترابيزات القسم من الرد: «tables» رقم في /dining/areas، وقايمة في /dining/tables.
  static int countOf(Map<String, dynamic> area) {
    final t = area['tables'];
    if (t is List) return t.length;
    if (t is num) return t.toInt();
    final c = area['tablesCount'];
    return c is num ? c.toInt() : 0;
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      final s = await widget.api.get('/settings') as Map<String, dynamic>;
      final wifi = await widget.api.get('/dining/wifi') as Map<String, dynamic>;
      final list = areasOf(await widget.api.get('/dining/areas'));
      if (!mounted) return;
      setState(() {
        kitchenMin.text = '${s['prepMinutesKitchen'] ?? 15}';
        drinksMin.text = '${s['prepMinutesDrinks'] ?? 10}';
        // النسبة القديمة الواحدة بتتحول للاتنين لحد ما تتعدل كل واحدة لوحدها
        wastePct.text = '${s['wastePctKitchen'] ?? s['wasteAllowancePct'] ?? 0}';
        wasteBarPct.text = '${s['wastePctBar'] ?? s['wasteAllowancePct'] ?? 0}';
        servicePct.text = '${s['servicePct'] ?? 0}';
        vatPct.text = '${s['vatPct'] ?? 0}';
        vatRegistered = '${s['vatRegistered'] ?? '0'}' == '1';
        wifiSsid.text = '${wifi['ssid'] ?? ''}';
        wifiPass.text = '';
        areas = list;
        for (final c in tables.values) { c.dispose(); }
        tables.clear();
        for (final m in list) {
          final id = m['id'];
          if (id is! int) continue;
          tables[id] = TextEditingController(text: '${countOf(m)}');
        }
        loading = false;
      });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  int? _int(TextEditingController c, {int min = 0, int max = 100000}) {
    final v = int.tryParse(c.text.trim());
    if (v == null || v < min || v > max) return null;
    return v;
  }

  /// لينك شاشة المحطة: السيرفر بيعمل توكن للمحطة، وهنا بنعرض اللينك كامل بعنوان الجهاز
  Future<void> _stationLink(String station) async {
    try {
      final r = await widget.api.get('/station/link?station=$station') as Map<String, dynamic>;
      final url = '${widget.api.baseUrl}${r['path']}';
      if (!mounted) return;
      await showDialog<void>(context: context, builder: (ctx) => AlertDialog(
        title: Text(station == 'DRINKS' ? 'لينك شاشة البار' : 'لينك شاشة المطبخ'),
        content: SizedBox(width: 420, child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('افتح اللينك ده في متصفح التابلت اللي في المحطة (نفس الشبكة):', style: TextStyle(fontSize: 12)),
          const SizedBox(height: 8),
          SelectableText(url, key: const Key('stationLinkUrl'), textDirection: TextDirection.ltr),
        ])),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('تم'))],
      ));
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    }
  }

  Future<void> _save() async {
    final k = _int(kitchenMin, min: 1, max: 240);
    final d = _int(drinksMin, min: 1, max: 240);
    final w = _int(wastePct, max: 50);
    final wb = _int(wasteBarPct, max: 50);
    final sv = _int(servicePct, max: 100);
    final vt = _int(vatPct, max: 100);
    if (k == null || d == null || w == null || wb == null || sv == null || vt == null) {
      setState(() => error = 'فيه رقم غير صحيح: وقت التجهيز من ١ لـ٢٤٠ دقيقة، سماحية الهالك لحد ٥٠٪، الخدمة والضريبة لحد ١٠٠٪.');
      return;
    }
    setState(() { saving = true; error = null; saved = null; });
    try {
      await widget.api.put('/settings', {
        'prepMinutesKitchen': '$k', 'prepMinutesDrinks': '$d', 'wastePctKitchen': '$w', 'wastePctBar': '$wb',
        'servicePct': '$sv', 'vatRegistered': vatRegistered ? '1' : '0', 'vatPct': '$vt',
      });
      if (wifiSsid.text.trim().isNotEmpty) {
        await widget.api.post('/dining/wifi', {'ssid': wifiSsid.text.trim(), 'pass': wifiPass.text, 'auth': 'WPA'});
      }
      for (final entry in tables.entries) {
        final n = int.tryParse(entry.value.text.trim());
        if (n == null || n < 0 || n > 200) continue;
        await widget.api.post('/dining/areas/${entry.key}/tables-count', {'count': n});
      }
      if (!mounted) return;
      setState(() { saving = false; saved = 'الإعدادات اتحفظت.'; });
      await _load();
    } on ApiError catch (e) {
      if (mounted) setState(() { saving = false; error = e.message; });
    }
  }

  @override
  Widget build(BuildContext context) {
    // مفتاح للقايمة: التصوير بيروح للقسم اللي تحت بـdrag عليها، مش بـScrollable.last
    // اللي كان بيطلّع شريط القايمة الجانبي ويسيب الصفحة زي ما هي.
    return ListView(key: const Key('restaurantSettingsList'), padding: const EdgeInsets.all(16), children: [
      if (loading) const LinearProgressIndicator(minHeight: 3),
      if (error != null) Container(
        margin: const EdgeInsets.only(bottom: 12), padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(color: const Color(0xFFFDF0EF), borderRadius: BorderRadius.circular(10), border: Border.all(color: Brand.danger)),
        child: Text(error!, style: const TextStyle(color: Brand.danger)),
      ),
      if (saved != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(saved!, style: const TextStyle(color: Brand.ok, fontWeight: FontWeight.w800))),
      _Card(title: 'أوقات التجهيز', children: [
        LabeledField('المطبخ (دقائق)', TextField(key: const Key('prepKitchen'), controller: kitchenMin, keyboardType: TextInputType.number)),
        LabeledField('المشروبات (دقائق)', TextField(key: const Key('prepDrinks'), controller: drinksMin, keyboardType: TextInputType.number)),
        const Text('الطلب اللي يعدّي الوقت ده بيتعلّم «متأخر» ويضرب تنبيه في شاشة المطبخ.', style: TextStyle(fontSize: 12, color: Brand.textSecondary)),
        const Divider(height: 24),
        const Text('شاشات المحطات على الشبكة', style: TextStyle(fontWeight: FontWeight.bold)),
        const SizedBox(height: 4),
        const Text('افتح شاشة المطبخ أو البار على تابلت أو شاشة تانية في نفس الشبكة: خد اللينك وافتحه في المتصفح. '
            'الصفحة بتحدّث لوحدها كل ٥ ثواني وبتضرب صوت لما تيجي تذكرة، والموظف بيضغط «جاهز» من الشاشة نفسها.',
          style: TextStyle(fontSize: 12, color: Brand.textSecondary)),
        const SizedBox(height: 8),
        Wrap(spacing: 8, children: [
          OutlinedButton.icon(key: const Key('kitchenLinkBtn'), icon: const Icon(Icons.soup_kitchen_outlined),
            label: const Text('لينك شاشة المطبخ'), onPressed: () => _stationLink('KITCHEN')),
          OutlinedButton.icon(key: const Key('barLinkBtn'), icon: const Icon(Icons.local_cafe_outlined),
            label: const Text('لينك شاشة البار'), onPressed: () => _stationLink('DRINKS')),
        ]),
      ]),
      const SizedBox(height: 14),
      _Card(title: 'سماحية الهالك', children: [
        LabeledField('نسبة الهالك — المطبخ %', TextField(key: const Key('wastePct'), controller: wastePct, keyboardType: TextInputType.number)),
        LabeledField('نسبة الهالك — البار %', TextField(key: const Key('wastePctBar'), controller: wasteBarPct, keyboardType: TextInputType.number)),
        const Text('بتتطبّق على المكوّنات اللي وصفاتها مالها سماحية مسجلة. الفرق اللي بعدها يبقى «فرق غير مفسَّر».', style: TextStyle(fontSize: 12, color: Brand.textSecondary)),
      ]),
      const SizedBox(height: 14),
      _Card(title: 'الخدمة والضريبة', children: [
        LabeledField('نسبة الخدمة %', TextField(key: const Key('servicePct'), controller: servicePct, keyboardType: TextInputType.number)),
        Row(children: [
          const Expanded(child: Text('المحل مسجّل في الضريبة', style: TextStyle(fontWeight: FontWeight.w700))),
          Switch(key: const Key('vatRegistered'), value: vatRegistered, onChanged: (v) => setState(() => vatRegistered = v)),
        ]),
        LabeledField('نسبة الضريبة % (الأسعار شاملة)', TextField(key: const Key('vatPct'), controller: vatPct, keyboardType: TextInputType.number, enabled: vatRegistered)),
      ]),
      const SizedBox(height: 14),
      _Card(title: 'واي فاي المكان', children: [
        LabeledField('اسم الشبكة', TextField(key: const Key('wifiSsid'), controller: wifiSsid)),
        LabeledField('الباسورد (سيبه فاضي لو مش عايز تغيّره)', TextField(key: const Key('wifiPass'), controller: wifiPass, obscureText: true)),
      ]),
      const SizedBox(height: 14),
      _Card(title: 'عدد الترابيزات لكل قسم', children: [
        // القسم ما ينفعش يطلع فاضي من غير كلام: لو مفيش أقسام، بنقول ليه وبنقول يعمل إيه.
        if (areas.isEmpty) Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Row(children: [
            const Expanded(child: Text('مفيش أقسام في المكان ده لسه. اعمل الأقسام من شاشة «الترابيزات» الأول، وبعدين ارجع هنا تظبط عدد ترابيزات كل قسم.',
              style: TextStyle(fontSize: 12, color: Brand.textSecondary))),
            TextButton.icon(key: const Key('reloadAreas'), onPressed: loading ? null : _load,
              icon: const Icon(Icons.refresh, size: 18), label: const Text('تحديث')),
          ]),
        ),
        for (final a in areas) Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(children: [
            Expanded(child: Text('${a['name'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700))),
            SizedBox(width: 110, child: TextField(
              key: Key('tables-${a['id']}'),
              controller: tables[a['id'] as int],
              keyboardType: TextInputType.number,
              textAlign: TextAlign.center,
            )),
          ]),
        ),
        if (areas.isNotEmpty) Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Row(children: [
            const Expanded(child: Text('التقليل بيوقف الترابيزات من الأعلى، ومايقفلش ترابيزة عليها حساب مفتوح.', style: TextStyle(fontSize: 12, color: Brand.textSecondary))),
            IconButton(key: const Key('reloadAreas'), tooltip: 'تحديث الأقسام', onPressed: loading ? null : _load, icon: const Icon(Icons.refresh, size: 18)),
          ]),
        ),
      ]),
      const SizedBox(height: 18),
      FilledButton.icon(
        key: const Key('saveRestaurantSettings'),
        onPressed: saving ? null : _save,
        icon: const Icon(Icons.save), label: Text(saving ? 'بيحفظ...' : 'حفظ الإعدادات'),
        style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
      ),
    ]);
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.title, required this.children});
  final String title;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0xFFD5DAE3))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: Brand.navy)),
          const SizedBox(height: 10),
          ...children,
        ]),
      );
}
