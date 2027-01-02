import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show SystemSound, SystemSoundType;
import 'package:url_launcher/url_launcher.dart';
import '../kitchen_alerts.dart';
import '../api.dart';
import '../money.dart';
import '../theme.dart';
import 'ui.dart';
import '../receipts.dart';
import '../print_actions.dart';
import '../printing_pdf.dart';

/// شاشة الترابيزات: أقسام فوق، شبكة ترابيزات كبيرة بألوان الحالة، والإجمالي على كل ترابيزة.
/// الضغط على ترابيزة بيفتح فاتورتها. الألوان: أبيض فاضي، نبيتي مشغول، أخضر جاهز، برتقالي متأخر.
class TablesScreen extends StatefulWidget {
  const TablesScreen({super.key, required this.api});
  static const double minPageWidth = 420;
  final Api api;
  @override
  State<TablesScreen> createState() => _TablesScreenState();
}

class _TablesScreenState extends State<TablesScreen> {
  List<dynamic> areas = [];
  int areaId = 0;
  bool loading = true;
  String? error;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 15), (_) => _load(quiet: true));
  }

  @override
  void dispose() { _timer?.cancel(); super.dispose(); }

  Future<void> _load({bool quiet = false}) async {
    if (!quiet) setState(() { loading = true; error = null; });
    try {
      final rows = await widget.api.get('/dining/tables') as List<dynamic>;
      if (!mounted) return;
      setState(() {
        areas = rows;
        loading = false;
        if (areas.isNotEmpty && !areas.any((a) => a['id'] == areaId)) areaId = areas.first['id'] as int;
      });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  /// إدارة الأقسام: نفس صلاحية شاشة إعدادات المطعم (مالك أو مين عنده تعديل الأصناف)
  bool get canManage => widget.api.can('items_edit');

  /// كروت الترابيزات: السيرفر بيجهّز اللينك بعنوان الشبكة (مش localhost) وبمفتاح الشاشة،
  /// وبنفتحه في المتصفح عشان يطبع. من غير الزرار ده الصفحة مالهاش طريق من البرنامج.
  bool get canCards => widget.api.can('settings');

  Future<void> _openCards() async {
    try {
      final r = await widget.api.get('/dining/cards-link') as Map<String, dynamic>;
      final url = '${r['url'] ?? ''}';
      if (url.isEmpty) throw 'السيرفر مرجّعش لينك';
      final opened = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
      if (!opened) throw 'المتصفح مفتحش اللينك';
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('مش قادر يفتح صفحة كروت الترابيزات: $e')));
    }
  }

  int _countOf(Map<String, dynamic> a) {
    final t = a['tables'];
    if (t is List) return t.length;
    if (t is num) return t.toInt();
    return 0;
  }

  /// قسم جديد أو تعديل قسم: الاسم وعدد الترابيزات في مكان واحد، والحذف للأقسام الفاضية بس.
  Future<void> _areaDialog({Map<String, dynamic>? area}) async {
    final saved = await showDialog<bool>(
      context: context,
      builder: (_) => _AreaDialog(api: widget.api, area: area, countOf: _countOf),
    );
    if (saved == true) {
      await _load(quiet: true);
      if (mounted) toast(context, area == null ? 'اتضاف القسم.' : 'اتحفظ القسم.');
    }
  }

  Future<void> _open(Map<String, dynamic> table) async {
    final id = table['sessionId'] as int?;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => TableBillScreen(api: widget.api, tableId: table['id'] as int, sessionId: id)));
    _load(quiet: true);
  }

  Color _fill(Map<String, dynamic> t) {
    if (t['busy'] != true) return Colors.white;
    if ((t['late'] as num? ?? 0) > 0) return const Color(0xFFFFF4E5);
    if ((t['ready'] as num? ?? 0) > 0) return const Color(0xFFF1FBF4);
    return const Color(0xFFFFF7F7);
  }

  Color _edge(Map<String, dynamic> t) {
    if (t['busy'] != true) return const Color(0xFFCFD6E0);
    if ((t['late'] as num? ?? 0) > 0) return const Color(0xFFC97A10);
    if ((t['ready'] as num? ?? 0) > 0) return Brand.ok;
    return const Color(0xFF7B1F2B);
  }

  @override
  Widget build(BuildContext context) {
    // مش بنستخدم firstWhere بـorElse:null: السيرفر بيرجّع List<Map>، وساعتها orElse لازم ترجّع Map
    // والقيمة الفاضية بتوقع الشاشة. اللفة العادية شغالة مع أي شكل قايمة.
    Map<String, dynamic>? area;
    for (final a in areas) {
      if (a is Map && a['id'] == areaId) { area = Map<String, dynamic>.from(a); break; }
    }
    final tables = (area?['tables'] as List<dynamic>? ?? const []);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (loading) const LinearProgressIndicator(minHeight: 3),
        if (error != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: _ErrorLine(text: error!)),
        SizedBox(height: 44, child: Row(children: [
          Expanded(child: ListView(scrollDirection: Axis.horizontal, children: [
            for (final a in areas)
              Padding(padding: const EdgeInsets.only(left: 8), child: GestureDetector(
                // ضغطة طويلة على القسم = تعديله (اسمه وعدد ترابيزاته) أو حذفه
                onLongPress: canManage ? () => _areaDialog(area: a) : null,
                child: ChoiceChip(
                  key: Key('areaChip-${a['id']}'),
                  label: Text('${a['name']} (${(a['tables'] as List).length})'),
                  selected: a['id'] == areaId,
                  onSelected: (_) => setState(() => areaId = a['id'] as int),
                ),
              )),
          ])),
          // إدارة الأقسام من هنا مباشرة — مش محتاج تروح لإعدادات المطعم
          if (canManage) ...[
            const SizedBox(width: 6),
            IconButton(key: const Key('editArea'), tooltip: 'تعديل القسم',
              onPressed: area == null ? null : () => _areaDialog(area: area),
              icon: const Icon(Icons.edit_outlined, size: 18)),
            TextButton.icon(key: const Key('addArea'), onPressed: () => _areaDialog(),
              icon: const Icon(Icons.add, size: 18), label: const Text('قسم جديد')),
          ],
          if (canCards) ...[
            const SizedBox(width: 6),
            TextButton.icon(key: const Key('printTableCards'),
              onPressed: _openCards, icon: const Icon(Icons.qr_code_2, size: 18), label: const Text('كروت QR')),
          ],
        ])),
        const SizedBox(height: 12),
        Expanded(child: LayoutBuilder(builder: (context, box) {
          final cols = (box.maxWidth / 190).floor().clamp(2, 8);
          return GridView.builder(
            gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: cols, mainAxisExtent: 132, crossAxisSpacing: 12, mainAxisSpacing: 12),
            itemCount: tables.length,
            itemBuilder: (context, k) {
              final t = tables[k] as Map<String, dynamic>;
              final busy = t['busy'] == true;
              final late = (t['late'] as num? ?? 0) > 0;
              final ready = (t['ready'] as num? ?? 0) > 0;
              return InkWell(
                key: Key('table-${t['number']}'),
                onTap: () => _open(t),
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(color: _fill(t), borderRadius: BorderRadius.circular(16), border: Border.all(color: _edge(t), width: 2)),
                  child: Stack(children: [
                    Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${t['number']}', style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w900, color: Brand.navy)),
                      const Spacer(),
                      // سطرين ممكن يتقلّبوا على سطرين على كارت ضيق — بنسيبهم يتقلّصوا بدل ما يطفحوا
                      Flexible(child: Text(busy ? (ready ? 'جاهز للتسليم' : ((t['inKitchen'] as num? ?? 0) > 0 ? 'في المطبخ ${t['inKitchen']} · ${t['items']} صنف' : '${t['items']} صنف · على الترابيزة')) : 'فاضية',
                        maxLines: 2, overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 13, color: Brand.textSecondary))),
                      if (busy) Flexible(child: Text(fmtMoney(t['totalPiasters'] as int? ?? 0), maxLines: 1, overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: Color(0xFF7B1F2B)))),
                    ]),
                    if (late || ready) Positioned(top: 0, left: 0, child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(color: late ? const Color(0xFFC97A10) : Brand.ok, borderRadius: BorderRadius.circular(999)),
                      child: Text(late ? 'متأخر ${t['late']}' : 'جاهز ${t['ready']}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700)),
                    )),
                  ]),
                ),
              );
            },
          );
        })),
      ]),
    );
  }
}

/// فاتورة الترابيزة: السطور، إضافة طلب، إرسال للمطبخ، والتحصيل.
class TableBillScreen extends StatefulWidget {
  static const double minPageWidth = 420;
  const TableBillScreen({super.key, required this.api, required this.tableId, this.sessionId});
  final Api api;
  final int tableId;
  final int? sessionId;
  @override
  State<TableBillScreen> createState() => _TableBillScreenState();
}

class _TableBillScreenState extends State<TableBillScreen> {
  Map<String, dynamic>? bill;
  int? sessionId;
  bool loading = true;
  String? error;

  @override
  void initState() {
    super.initState();
    sessionId = widget.sessionId;
    _load();
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      if (sessionId == null) {
        final s = await widget.api.post('/dining/tables/${widget.tableId}/open', {}) as Map<String, dynamic>;
        sessionId = s['id'] as int;
      }
      final b = await widget.api.get('/dining/sessions/$sessionId') as Map<String, dynamic>;
      if (mounted) setState(() { bill = b; loading = false; });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  Future<void> _send() async {
    try {
      await widget.api.post('/dining/sessions/$sessionId/send', {});
      await _load();
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  /// بيانات المحل للطباعة (الاسم واللوجو والفوتر) — بتتقري وقت الطباعة عشان تاخد آخر تعديل.
  Future<ShopInfo> _shop() async {
    try {
      final st = await widget.api.get('/settings') as Map<String, dynamic>;
      String? logo;
      try { logo = (await widget.api.get('/settings/logo') as Map<String, dynamic>)['data'] as String?; } catch (_) {}
      return ShopInfo.fromSettings(st, logo);
    } catch (_) { return ShopInfo(); }
  }

  /// فاتورة الترابيزة قبل التحصيل — العميل بيشوف حسابه على ورق.
  Future<void> _printBill() async {
    final b = bill;
    if (b == null) return;
    try {
      final shop = await _shop();
      final lines = (b['lines'] as List<dynamic>? ?? const []).map((l) {
        final m = l as Map<String, dynamic>;
        final qty = (m['qty'] as num? ?? 0).toInt();
        final price = (m['unitPricePiasters'] as num? ?? 0).toInt();
        return BillLine('${m['name']}', qty, price, price * qty,
            options: '${m['optionsText'] ?? ''}', note: '${m['note'] ?? ''}', sent: m['status'] != 'DRAFT');
      }).toList();
      await printTableBill(shop: shop.name.isEmpty ? 'المطعم' : shop.name,
        tableNumber: (b['tableNumber'] as num? ?? 0).toInt(), area: '${b['area'] ?? ''}',
        lines: lines, totalPiasters: (b['totalPiasters'] as num? ?? 0).toInt(),
        footer: shop.footer, logo: decodeLogo(shop.logoB64));
    } catch (_) {
      if (mounted) setState(() => error = 'مقدرتش أطبع الفاتورة. اتأكد إن فيه طابعة متظبطة في شاشة الطباعة.');
    }
  }

  Future<void> _settle() async {
    final total = bill?['totalPiasters'] as int? ?? 0;
    try {
      final r = await widget.api.post('/dining/sessions/$sessionId/settle', {'cashPiasters': total}) as Map<String, dynamic>;
      if (!mounted) return;
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تم التحصيل — فاتورة ${r['saleNumber'] ?? ''}')));
      // إيصال العميل بيتطبع بعد التحصيل على نفس إعدادات الطابعة، وفشل الطباعة ما يلغيش التحصيل
      unawaited(_printReceipt(r['saleNumber']));
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  Future<void> _printReceipt(dynamic saleNumber) async {
    if (saleNumber == null) return;
    try {
      final d = await widget.api.get('/sales/$saleNumber') as Map<String, dynamic>;
      await printReceipt(receiptFromSale(d, await _shop()), silent: true);
    } catch (_) { /* التحصيل تم؛ الإيصال ممكن يتطبع من شاشة الفواتير */ }
  }

  Future<void> _addItems() async {
    final picked = await showModalBottomSheet<List<Map<String, dynamic>>>(
      context: context, isScrollControlled: true,
      builder: (_) => _ItemPicker(api: widget.api),
    );
    if (picked == null || picked.isEmpty) return;
    try {
      await widget.api.post('/dining/sessions/$sessionId/lines', {'lines': picked});
      await _load();
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final b = bill;
    final lines = (b?['lines'] as List<dynamic>? ?? const []);
    return Scaffold(
      appBar: AppBar(title: Text(b == null ? 'ترابيزة' : 'ترابيزة ${b['tableNumber']} — ${b['area']}')),
      body: loading && b == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (error != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: _ErrorLine(text: error!)),
              for (final l in lines) ListTile(
                dense: true,
                title: Text('${l['qty']} × ${l['name']}${(l['optionsText'] ?? '') == '' ? '' : ' (${l['optionsText']})'}'),
                subtitle: l['status'] == 'DRAFT' ? const Text('مسودة — لسه ما اتبعتش', style: TextStyle(color: Brand.warn)) : null,
                trailing: Text(fmtMoney((l['unitPricePiasters'] as int) * (l['qty'] as int))),
              ),
              if (lines.isEmpty) const Padding(padding: EdgeInsets.symmetric(vertical: 24), child: Text('مفيش أصناف على الحساب لسه.', style: TextStyle(color: Brand.textSecondary))),
              const Divider(height: 28),
              Row(children: [
                Text('الإجمالي: ${fmtMoney(b?['totalPiasters'] as int? ?? 0)}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: Color(0xFF7B1F2B))),
                const Spacer(),
                if ((b?['unsent'] as int? ?? 0) > 0) Text('${b!['unsent']} سطر لسه ما اتبعتش', style: const TextStyle(color: Brand.warn)),
              ]),
              const SizedBox(height: 16),
              Wrap(spacing: 10, runSpacing: 10, children: [
                // الكابتن اللي معاه «أخذ طلب من الترابيزة» بيطلب ويبعت، والتحصيل لصاحب صلاحية البيع
                if (widget.api.can('dining_order') || widget.api.can('sell'))
                  FilledButton.icon(onPressed: _addItems, icon: const Icon(Icons.add), label: const Text('+ طلب')),
                if (widget.api.can('dining_order') || widget.api.can('sell'))
                  FilledButton.tonalIcon(onPressed: (b?['unsent'] as int? ?? 0) > 0 ? _send : null, icon: const Icon(Icons.send), label: Text('إرسال للمطبخ${(b?['unsent'] as int? ?? 0) > 0 ? ' (${b!['unsent']})' : ''}')),
                if (lines.isNotEmpty)
                  OutlinedButton.icon(onPressed: _printBill, icon: const Icon(Icons.print), label: const Text('طباعة الفاتورة')),
                if (widget.api.can('sell'))
                  FilledButton.icon(onPressed: (b?['totalPiasters'] as int? ?? 0) > 0 ? _settle : null, icon: const Icon(Icons.payments), label: const Text('تحصيل')),
              ]),
            ]),
    );
  }
}

/// اختيار الأصناف: قايمة قابلة للبحث، والكمية بتتجمع فوق.
class _ItemPicker extends StatefulWidget {
  const _ItemPicker({required this.api});
  final Api api;
  @override
  State<_ItemPicker> createState() => _ItemPickerState();
}

class _ItemPickerState extends State<_ItemPicker> {
  List<dynamic> items = [];
  final Map<int, Map<String, dynamic>> cart = {};
  String q = '';

  @override
  void initState() { super.initState(); _search(''); }

  Future<void> _search(String text) async {
    try {
      final rows = await widget.api.get('/items${text.isEmpty ? '' : '?q=${Uri.encodeQueryComponent(text)}'}') as List<dynamic>;
      if (mounted) setState(() => items = rows.where((i) => i['kind'] != 'RAW').toList());
    } on ApiError {
      // الشاشة بتفضل فاضية والقايمة بتترجع بالبحث التالي
    }
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.8,
      child: Padding(padding: const EdgeInsets.all(16), child: Column(children: [
        TextField(decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'دوّر على صنف…'), onChanged: (v) { q = v; _search(v); }),
        const SizedBox(height: 8),
        if (cart.isNotEmpty) Wrap(spacing: 8, runSpacing: 8, children: [
          for (final e in cart.values) Chip(label: Text('${e['name']} × ${e['qty']}'), onDeleted: () => setState(() => cart.remove(e['itemId']))),
        ]),
        const SizedBox(height: 8),
        Expanded(child: GridView.builder(
          gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent: 220, mainAxisExtent: 64, crossAxisSpacing: 8, mainAxisSpacing: 8),
          itemCount: items.length,
          itemBuilder: (context, k) {
            final it = items[k] as Map<String, dynamic>;
            return OutlinedButton(
              onPressed: () => setState(() {
                final id = it['id'] as int;
                cart.putIfAbsent(id, () => {'itemId': id, 'name': it['name'], 'qty': 0})['qty'] = (cart[id]!['qty'] as int) + 1;
              }),
              child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${it['name']}', maxLines: 1, overflow: TextOverflow.ellipsis),
                Text(fmtMoney(it['pricePiasters'] as int? ?? 0), style: const TextStyle(color: Brand.money, fontSize: 12)),
              ]),
            );
          },
        )),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(context), child: const Text('رجوع'))),
          const SizedBox(width: 10),
          Expanded(child: FilledButton(
            onPressed: cart.isEmpty ? null : () => Navigator.pop(context, [for (final e in cart.values) {'itemId': e['itemId'], 'qty': e['qty']}]),
            child: const Text('إضافة للحساب'),
          )),
        ]),
      ])),
    );
  }
}

/// شريط العدّادات فوق شاشة المطبخ/البار: المطبخ، البار، جاهز، متأخر، شكاوى، وأقدم طلب.
class _CounterStrip extends StatelessWidget {
  const _CounterStrip({required this.counter, required this.station});
  final Map<String, dynamic> counter;
  final String station;

  @override
  Widget build(BuildContext context) {
    int n(String k) => (counter[k] as num? ?? 0).toInt();
    final cells = <(String, int, Color)>[
      ('المطبخ', n('kitchen'), Brand.navy),
      ('البار', n('drinks'), Brand.navy),
      ('جاهز', n('ready'), Brand.ok),
      ('متأخر', n('late'), Brand.danger),
      ('شكاوى', n('complaints'), Brand.warn),
    ];
    return Row(children: [
      for (final c in cells) ...[
        Expanded(child: Container(
          margin: const EdgeInsets.only(left: 8),
          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: c.$3, width: 2)),
          child: Row(children: [
            Text('${c.$2}', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: c.$3)),
            const SizedBox(width: 8),
            Expanded(child: Text(c.$1, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Brand.textSecondary))),
          ]),
        )),
      ],
      Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
        decoration: BoxDecoration(color: const Color(0xFFF4F6FA), borderRadius: BorderRadius.circular(12), border: Border.all(color: const Color(0xFFD5DAE3))),
        child: Text('أقدم طلب منذ ${n('oldestMinutes')} دقيقة', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Brand.navy)),
      ),
    ]);
  }
}

/// شريط التنبيه فوق شاشة المطبخ/البار: قوي وباين، وفيه زرار الصوت.
/// الشاشة نفسها بتبقى ملوّنة بلون التنبيه عشان تبان من آخر الصالة حتى لو الصوت مكتوم.
class _AlertBar extends StatelessWidget {
  const _AlertBar({required this.muted, required this.kind, required this.newCount, required this.lateCount,
    required this.onSound, required this.onMute, required this.onAck});
  final bool muted;
  final AlertKind kind;
  final int newCount, lateCount;
  final VoidCallback onSound, onMute, onAck;

  @override
  Widget build(BuildContext context) {
    final late = lateCount > 0;
    final color = late ? Brand.danger : Brand.warn;
    final text = late
        ? (newCount > 0 ? 'طلبات جديدة ($newCount) وفي $lateCount طلب متأخر' : '$lateCount طلب متأخر — محتاج متابعة')
        : (newCount > 0 ? '$newCount طلب جديد وصل' : 'في طلبات محتاجة متابعة');
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12), border: Border.all(color: color, width: 2)),
      child: Row(children: [
        Icon(late ? Icons.alarm : Icons.notifications_active, color: color, size: 26),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: color))),
        if (muted)
          FilledButton.icon(onPressed: onSound, icon: const Icon(Icons.volume_up), label: const Text('تشغيل الصوت'))
        else
          OutlinedButton.icon(onPressed: onMute, icon: const Icon(Icons.volume_off), label: const Text('كتم')),
        const SizedBox(width: 8),
        TextButton(onPressed: onAck, child: const Text('تم')),
      ]),
    );
  }
}

/// شاشة المطبخ أو البار: تذاكر بالأصناف والوقت المنقضي، وزرار واحد «جاهز».
class KitchenScreen extends StatefulWidget {
  const KitchenScreen({super.key, required this.api, required this.station});
  static const double minPageWidth = 420;
  final Api api;
  final String station; // KITCHEN أو DRINKS
  @override
  State<KitchenScreen> createState() => _KitchenScreenState();
}

class _KitchenScreenState extends State<KitchenScreen> {
  List<dynamic> tickets = [];
  Map<String, dynamic> counter = const {};
  final KitchenAlerts alerts = KitchenAlerts();
  bool _firstLoad = true;
  bool muted = false;
  AlertKind lastAlert = AlertKind.none;
  bool loading = true;
  String? error;
  Timer? _timer;
  // رقم آخر طلب: رد قديم وصل متأخر مايمسحش قايمة أحدث منه
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) => _load(quiet: true));
  }

  @override
  void dispose() { _timer?.cancel(); super.dispose(); }

  Future<void> _load({bool quiet = false}) async {
    final mine = ++_seq;
    if (!quiet) setState(() { loading = true; error = null; });
    try {
      final rows = await widget.api.get('/kitchen/tickets?station=${widget.station}') as List<dynamic>;
      Map<String, dynamic> c = const {};
      try { c = await widget.api.get('/kitchen/counter') as Map<String, dynamic>; } catch (_) { /* الشريط مش أساسي: التذاكر تفضل شغالة */ }
      if (mine != _seq) return;   // فيه تحديث أحدث منه: سيبنا القايمة على حالها
      final limit = widget.station == 'DRINKS' ? 10 : 15;
      final ids = [for (final t in rows) (t as Map<String, dynamic>)['id'] as int];
      final lateIds = [for (final t in rows) if ((t as Map<String, dynamic>)['status'] != 'READY' && _minutes(t) >= limit) t['id'] as int];
      // أول ما الشاشة تفتح: التذاكر اللي موجودة مش «جديدة»، فمافيش صوت مفاجئ
      AlertKind kind = AlertKind.none;
      if (_firstLoad) { alerts.markSeen(ids); _firstLoad = false; }
      else { kind = alerts.review(ids: ids, lateIds: lateIds); if (kind != AlertKind.none) _beep(kind); }
      if (mounted) setState(() { tickets = rows; counter = c; loading = false; lastAlert = kind; });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  /// صوت التنبيه: الجديد نغمة تنبيه، والمتأخر نقرتين متتاليتين عشان يتفرقوا بالودن.
  /// المتصفح بيمنع الصوت قبل أول تفاعل من المستخدم، فالشاشة بتعرض زرار «تشغيل الصوت».
  void _beep(AlertKind kind) {
    if (muted) return;
    if (kind == AlertKind.newOrder) {
      SystemSound.play(SystemSoundType.alert);
    } else if (kind == AlertKind.late) {
      SystemSound.play(SystemSoundType.click);
      Future.delayed(const Duration(milliseconds: 180), () => SystemSound.play(SystemSoundType.click));
    }
  }

  void _acknowledgeAll() {
    alerts.acknowledge([for (final t in tickets) (t as Map<String, dynamic>)['id'] as int]);
    setState(() => lastAlert = AlertKind.none);
  }

  Future<void> _act(int id, String action) async {
    try {
      alerts.acknowledge([id]);
      await widget.api.post('/kitchen/tickets/$id/$action', {});
      await _load(quiet: true);
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  int _minutes(Map<String, dynamic> t) {
    final started = DateTime.tryParse('${t['startedAt'] ?? t['at'] ?? ''}')?.toLocal();
    if (started == null) return 0;
    final m = DateTime.now().difference(started).inMinutes;
    return m < 0 ? 0 : m;
  }

  @override
  Widget build(BuildContext context) {
    final limit = widget.station == 'DRINKS' ? 10 : 15;
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (loading) const LinearProgressIndicator(minHeight: 3),
        if (error != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: _ErrorLine(text: error!)),
        _CounterStrip(counter: counter, station: widget.station),
        if (muted || lastAlert != AlertKind.none) ...[
          const SizedBox(height: 10),
          _AlertBar(
            muted: muted, kind: lastAlert,
            newCount: tickets.where((t) => (t as Map<String, dynamic>)['status'] == 'NEW').length,
            lateCount: tickets.where((t) => (t as Map<String, dynamic>)['status'] != 'READY' && _minutes(t) >= (widget.station == 'DRINKS' ? 10 : 15)).length,
            onSound: () { setState(() => muted = false); _beep(AlertKind.newOrder); },
            onMute: () => setState(() => muted = true),
            onAck: _acknowledgeAll,
          ),
        ],
        const SizedBox(height: 12),
        Expanded(child: LayoutBuilder(builder: (context, box) {
          final cols = (box.maxWidth / 320).floor().clamp(1, 4);
          return GridView.builder(
            gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: cols, mainAxisExtent: 210, crossAxisSpacing: 12, mainAxisSpacing: 12),
            itemCount: tickets.length,
            itemBuilder: (context, k) {
              final t = tickets[k] as Map<String, dynamic>;
              final mins = _minutes(t);
              final late = t['status'] != 'READY' && mins >= limit;
              final ready = t['status'] == 'READY';
              final lines = (t['lines'] as List<dynamic>? ?? const []);
              return Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: ready ? const Color(0xFFF1FBF4) : (late ? const Color(0xFFFDF0EF) : Colors.white),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: ready ? Brand.ok : (late ? Brand.danger : (t['status'] == 'NEW' ? Brand.warn : const Color(0xFFD5DAE3))), width: 2),
                ),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Text('ترابيزة ${t['tableNumber']}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: Brand.navy)),
                    const Spacer(),
                    Text('منذ $mins دقيقة${late ? ' — متأخر' : ''}', style: TextStyle(fontWeight: FontWeight.w700, color: late ? Brand.danger : Brand.textSecondary)),
                  ]),
                  Text('${t['area']} · ${t['status'] == 'NEW' ? 'جديد' : (t['status'] == 'PREPARING' ? 'قيد التحضير' : 'جاهز')}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Color(0xFF4B5563))),
                  const SizedBox(height: 6),
                  Expanded(child: ListView(children: [
                    for (final l in lines) Padding(padding: const EdgeInsets.symmetric(vertical: 2),
                      child: Text('${l['qty']} × ${l['name']}${(l['options'] ?? '') == '' ? '' : ' (${l['options']})'}',
                        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: Brand.navyDeep))),
                  ])),
                  Row(children: [
                    if (!ready && (widget.api.can('sell'))) FilledButton(onPressed: () => _act(t['id'] as int, 'ready'), child: const Text('جاهز')),
                    if (ready) ...[
                      if (widget.api.can('dining_serve') || widget.api.can('sell'))
                        FilledButton(onPressed: () => _act(t['id'] as int, 'served'), child: const Text('تم التسليم')),
                      const SizedBox(width: 8),
                      OutlinedButton(onPressed: () => _act(t['id'] as int, 'back'), child: const Text('رجوع')),
                    ],
                  ]),
                ]),
              );
            },
          );
        })),
      ]),
    );
  }
}


/// سطر خطأ موحّد في الشاشة (أحمر فاتح، والنص مقروء).
class _ErrorLine extends StatelessWidget {
  const _ErrorLine({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(color: const Color(0xFFFDECEC), borderRadius: BorderRadius.circular(12), border: Border.all(color: const Color(0xFFF3B4B4))),
    child: Text(text, style: const TextStyle(color: Color(0xFF8A1C1C), fontWeight: FontWeight.w600)),
  );
}

/// حوار قسم جديد / تعديل قسم. بيملك الـTextEditingController ويتخلص منه في dispose،
/// عشان ما يتستعملش بعد ما الحوار يتقفل (كان بيوقع الشاشة في التست).
class _AreaDialog extends StatefulWidget {
  const _AreaDialog({required this.api, required this.countOf, this.area});
  final Api api;
  final Map<String, dynamic>? area;
  final int Function(Map<String, dynamic>) countOf;
  @override
  State<_AreaDialog> createState() => _AreaDialogState();
}

class _AreaDialogState extends State<_AreaDialog> {
  late final TextEditingController name = TextEditingController(text: widget.area == null ? '' : '${widget.area!['name'] ?? ''}');
  late final TextEditingController count = TextEditingController(text: widget.area == null ? '0' : '${widget.countOf(widget.area!)}');
  String? err;
  bool saving = false;

  bool get isNew => widget.area == null;
  List<Map> get _tables => ((widget.area?['tables'] as List?) ?? const []).whereType<Map>().toList();
  int get busyTables => _tables.where((t) => t['busy'] == true).length;
  int get tableCount => _tables.length;

  @override
  void dispose() { name.dispose(); count.dispose(); super.dispose(); }

  Future<void> _save() async {
    final nm = name.text.trim();
    final n = int.tryParse(count.text.trim());
    if (nm.isEmpty) { setState(() => err = 'اكتب اسم القسم.'); return; }
    if (n == null || n < 0 || n > 200) { setState(() => err = 'عدد الترابيزات من ٠ لـ ٢٠٠.'); return; }
    setState(() { saving = true; err = null; });
    try {
      var id = widget.area?['id'] as int?;
      if (isNew) {
        final r = await widget.api.post('/dining/areas', {'name': nm});
        id = (r is Map ? (r['id'] ?? (r['area'] is Map ? r['area']['id'] : null)) : null) as int?;
      } else {
        await widget.api.put('/dining/areas/$id', {'name': nm});
      }
      if (id != null) await widget.api.post('/dining/areas/$id/tables-count', {'count': n});
      if (mounted) Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) setState(() { saving = false; err = e.message; });
    }
  }

  Future<void> _delete() async {
    final target = widget.area!;
    final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(
      title: Text('حذف قسم «${target['name']}»؟'),
      content: Text(tableCount == 0
          ? 'القسم فاضي، هيتشال خلاص.'
          : 'هيتشال القسم و${tableCount == 1 ? 'الترابيزة اللي فيه' : '$tableCount ترابيزة اللي فيه'}. '
            'الحسابات المفتوحة مش بتتلمس — لو فيه ترابيزة عليها حساب، الحذف بيتقفل.'),
      actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('إلغاء')),
        FilledButton(key: const Key('confirmDeleteArea'), onPressed: () => Navigator.pop(c, true), child: const Text('احذف'))],
    ));
    if (ok != true) return;
    try {
      // السيرفر بيمسح ترابيزات القسم معاه (أو بيخفيه لو عليه تاريخ حسابات) — نداء واحد
      await widget.api.delete('/dining/areas/${target['id']}');
      if (mounted) Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) setState(() => err = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      scrollable: true,
      title: Text(isNew ? 'قسم جديد' : 'تعديل قسم'),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        TextField(key: const Key('areaName'), controller: name, autofocus: true,
          decoration: const InputDecoration(labelText: 'اسم القسم', hintText: 'مثال: الصالة، التراس، الكافيه')),
        const SizedBox(height: 10),
        TextField(key: const Key('areaTables'), controller: count, keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'عدد الترابيزات')),
        if (err != null) Padding(padding: const EdgeInsets.only(top: 10),
          child: Text(err!, key: const Key('areaError'), style: const TextStyle(color: Brand.danger))),
        if (!isNew && busyTables > 0) Padding(padding: const EdgeInsets.only(top: 10),
          child: Text('فيه $busyTables ترابيزة عليها حساب مفتوح — اقفل الحساب الأول عشان تقدر تحذف القسم.',
            key: const Key('areaBusyHint'), style: const TextStyle(fontSize: 12))),
      ])),
      actions: [
        if (!isNew) TextButton(key: const Key('deleteArea'), onPressed: busyTables > 0 || saving ? null : _delete,
          child: const Text('حذف القسم', style: TextStyle(color: Brand.danger))),
        TextButton(onPressed: saving ? null : () => Navigator.pop(context), child: const Text('إلغاء')),
        FilledButton(key: const Key('saveArea'), onPressed: saving ? null : _save, child: const Text('حفظ')),
      ],
    );
  }
}
