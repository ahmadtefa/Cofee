import 'package:flutter/material.dart';
import '../api.dart';
import '../money.dart';
import '../theme.dart';

/// وصفة الصنف: كل وحدة من الصنف بتاكل كمية من المواد الخام.
///
/// الكمية بالوحدة الأساسية للمادة: جرام للموزون/السائل، وقطعة للقطعة (نفس قاعدة السيرفر في
/// `backend/src/dining/recipe.ts`). الشاشة بتقرا من `GET /items/:id/recipe` وبتكتب بـ`PUT`،
/// ورد السيرفر نفسه هو اللي بيحدد الأسماء والتكلفة والربح.
class RecipeScreen extends StatefulWidget {
  const RecipeScreen({super.key, required this.api, this.itemId, this.itemName = ''});
  final Api api;
  /// null = وصفة جديدة: الصنف بيتعمل مع الوصفة في خطوة واحدة من نفس الشاشة.
  final int? itemId;
  final String itemName;
  @override
  State<RecipeScreen> createState() => _RecipeScreenState();
}

class _RecipeRow {
  _RecipeRow({this.componentId, this.name = '', required int qty, this.weight = false})
      : qty = TextEditingController(text: qty == 0 ? '' : '$qty');
  int? componentId;
  String name;
  bool weight;
  final TextEditingController qty;
}

class _RecipeScreenState extends State<RecipeScreen> {
  final rows = <_RecipeRow>[];
  List<Map<String, dynamic>> raw = const [];
  bool loading = true;
  bool saving = false;
  // المحطة: نفس حقل الصنف `station` — بتتغير من هنا ومن شاشة الأصناف، ومصدر واحد للحقيقة
  String station = 'NONE';
  // وقت تحضير الصنف بالدقايق (فاضي = وقت المحطة من إعدادات المطعم)
  final prep = TextEditingController();
  // اسم الصنف نفسه: ظاهر هنا وبيتعدل ويتحفظ مع الوصفة
  final name = TextEditingController();
  // سعر البيع: لازم وقت إنشاء صنف جديد (بيتباع بيه)، ومالوش لازمة في التعديل
  final priceCtl = TextEditingController();
  /// الصنف اللي الشاشة شغالة عليه؛ null = صنف جديد بيتعمل دلوقتي
  int? editingId;
  bool get isNew => editingId == null;
  int cost = 0;
  int profit = 0;
  int price = 0;
  String? error;
  String? saved;

  @override
  void initState() { super.initState(); editingId = widget.itemId; _load(); }

  @override
  void dispose() {
    prep.dispose();
    name.dispose();
    priceCtl.dispose();
    for (final r in rows) { r.qty.dispose(); }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      if (isNew) {
        final all = await widget.api.get('/items');
        if (!mounted) return;
        setState(() {
          raw = [
            for (final i in (all is List ? all : const []))
              if (i is Map && i['kind'] == 'RAW' && i['active'] != false) Map<String, dynamic>.from(i)
          ];
          loading = false;
        });
        return;
      }
      final r = await widget.api.get('/items/$editingId/recipe') as Map<String, dynamic>;
      final item = (r['item'] as Map?) ?? const {};
      final parts = (r['parts'] as List?) ?? const [];
      final all = await widget.api.get('/items');
      if (!mounted) return;
      setState(() {
        station = '${item['station'] ?? 'NONE'}';
        name.text = '${item['name'] ?? widget.itemName}';
        prep.text = item['prepMinutes'] == null ? '' : '${item['prepMinutes']}';
        price = (item['pricePiasters'] as num?)?.toInt() ?? 0;
        cost = (r['costPiasters'] as num?)?.toInt() ?? 0;
        profit = (r['profitPiasters'] as num?)?.toInt() ?? 0;
        raw = [
          for (final i in (all is List ? all : const []))
            if (i is Map && i['kind'] == 'RAW' && i['active'] != false) Map<String, dynamic>.from(i)
        ];
        rows.clear();
        for (final p in parts) {
          final m = Map<String, dynamic>.from(p as Map);
          final c = Map<String, dynamic>.from((m['component'] as Map?) ?? const {});
          rows.add(_RecipeRow(componentId: c['id'] as int?, name: '${c['name'] ?? ''}',
            qty: (m['qtyPerUnit'] as num?)?.toInt() ?? 0, weight: '${c['unitType']}' == 'WEIGHT'));
        }
        loading = false;
      });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  /// صنف موجود بالفعل: نختاره ونكمّل وصفته من نفس الشاشة بدل ما نعمل صنف جديد.
  Future<void> _pickExisting() async {
    List<Map<String, dynamic>> list;
    try {
      final items = await widget.api.get('/items');
      final all = (items is Map ? items['items'] : items) as List? ?? const [];
      list = [for (final i in all) if (i is Map && '${i['kind']}' != 'RAW') Map<String, dynamic>.from(i)];
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
      return;
    }
    if (!mounted) return;
    final picked = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('اختار الصنف'),
        content: SizedBox(width: 380, height: 420, child: list.isEmpty
          ? const Text('مفيش أصناف بتتباع. اكتب اسم الصنف الجديد فوق.')
          : ListView(children: [
              for (final c in list)
                ListTile(key: Key('pickItem-${c['id']}'), title: Text('${c['name']}'),
                  subtitle: Text(fmtMoney((c['pricePiasters'] as num?)?.toInt() ?? 0)),
                  onTap: () => Navigator.pop(ctx, c)),
            ])),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء'))],
      ),
    );
    if (picked == null || !mounted) return;
    setState(() { editingId = picked['id'] as int; name.text = '${picked['name']}'; });
    await _load();
  }

  Future<void> _save() async {
    setState(() { saving = true; error = null; saved = null; });
    try {
      final parts = <Map<String, dynamic>>[];
      for (final r in rows) {
        if (r.componentId == null) continue;
        final q = int.tryParse(r.qty.text.trim());
        if (q == null || q <= 0) {
          setState(() { saving = false; error = 'فيه مكوّن كميته مش صحيحة. اكتب كمية أكبر من صفر (جرام للموزون، قطعة للقطعة).'; });
          return;
        }
        parts.add({'componentId': r.componentId, 'qtyPerUnit': q});
      }
      // المحطة بتتحفظ على الصنف نفسه (مش حقل تاني في الوصفة) عشان تبان في شاشة الأصناف وكارت الصنف
      final nm = name.text.trim();
      if (nm.isEmpty) {
        setState(() { saving = false; error = 'اسم الصنف فاضي. اكتب اسم الصنف.'; });
        return;
      }
      final pm = int.tryParse(prep.text.trim());
      var id = editingId;
      if (isNew) {
        final pr = parseMoney(priceCtl.text.trim());
        if (pr == null) {
          setState(() { saving = false; error = 'سعر البيع غير صحيح. اكتب أرقام فقط مثل 25 أو 25.50.'; });
          return;
        }
        final made = await widget.api.post('/items', {'name': nm, 'pricePiasters': pr, 'station': station,
          'prepMinutes': (pm != null && pm > 0) ? pm : null, 'kind': 'SOLD'}) as Map<String, dynamic>;
        id = made['id'] as int?;
        if (id == null) {
          setState(() { saving = false; error = 'السيرفر مرحّعش رقم الصنف الجديد.'; });
          return;
        }
        editingId = id;
      } else if (widget.api.can('items_edit')) {
        // المحطة بتتحفظ على الصنف نفسه (مش حقل تاني في الوصفة) عشان تبان في شاشة الأصناف وكارت الصنف
        await widget.api.put('/items/$id', {'name': nm, 'station': station, 'prepMinutes': (pm != null && pm > 0) ? pm : null});
      }
      final r = await widget.api.put('/items/$id/recipe', {'parts': parts}) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        saving = false;
        saved = isNew ? 'الصنف والوصفة اتحفظوا.' : 'الوصفة اتحفظت.';
        cost = (r['costPiasters'] as num?)?.toInt() ?? cost;
        profit = (r['profitPiasters'] as num?)?.toInt() ?? profit;
      });
      await _load();
    } on ApiError catch (e) {
      if (mounted) setState(() { saving = false; error = e.message; });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(isNew ? 'وصفة جديدة' : 'وصفة: ${name.text.isEmpty ? widget.itemName : name.text}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (loading) const LinearProgressIndicator(minHeight: 3),
        if (error != null) Container(
          margin: const EdgeInsets.only(bottom: 12), padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(color: const Color(0xFFFDF0EF), borderRadius: BorderRadius.circular(10), border: Border.all(color: Brand.danger)),
          child: Text(error!, style: const TextStyle(color: Brand.danger)),
        ),
        if (saved != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(saved!, style: const TextStyle(color: Brand.ok, fontWeight: FontWeight.w800))),
        if (isNew) Padding(padding: const EdgeInsets.only(bottom: 10), child: Align(alignment: AlignmentDirectional.centerStart,
          child: OutlinedButton.icon(key: const Key('recipePickExisting'), onPressed: saving ? null : _pickExisting,
            icon: const Icon(Icons.inventory_2_outlined), label: const Text('الصنف موجود بالفعل؟ اختاره من الأصناف')))),
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('سعر البيع: ${fmtMoney(price)}   ·   تكلفة الوصفة: ${fmtMoney(cost)}   ·   الربح: ${fmtMoney(profit)}',
            key: const Key('recipeTotals'), style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          const Text('الكمية بالوحدة الأساسية للمادة: جرام للموزون والسائل، وقطعة للقطعة.', style: TextStyle(fontSize: 12, color: Brand.textSecondary)),
          const SizedBox(height: 10),
          if (isNew) Padding(padding: const EdgeInsets.only(bottom: 8), child: TextField(key: const Key('recipePrice'), controller: priceCtl,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(labelText: 'سعر البيع', helperText: 'السعر اللي الطبق بيتباع بيه في شاشة البيع', isDense: true))),
          TextField(key: const Key('recipeName'), controller: name,
            decoration: const InputDecoration(labelText: 'اسم الصنف', helperText: 'اسم الصنف زي ما بيظهر في القايمة والفاتورة', isDense: true)),
          const SizedBox(height: 8),
          // المحطة اللي الوصفة بتروح عليها: بتحدد إذا كانت بتظهر في شاشة المطبخ ولا البار
          DropdownButtonFormField<String>(
            key: const Key('recipeStationField'),
            initialValue: station,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'المحطة', helperText: 'بتظهر في شاشة إيه', isDense: true),
            items: const [
              DropdownMenuItem<String>(value: 'NONE', child: Text('بدون محطة (مفيش تذكرة)')),
              DropdownMenuItem<String>(value: 'KITCHEN', child: Text('مطبخ')),
              DropdownMenuItem<String>(value: 'DRINKS', child: Text('بار')),
            ],
            onChanged: saving ? null : (v) => setState(() => station = v ?? 'NONE'),
          ),
          const SizedBox(height: 8),
          TextField(key: const Key('recipePrep'), controller: prep, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'وقت التحضير (دقايق)', helperText: 'فاضي = وقت المحطة من الإعدادات', isDense: true)),
        ]))),
        const SizedBox(height: 12),
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('المكونات', style: TextStyle(fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          if (rows.isEmpty) const Text('مفيش مكونات في الوصفة. ضيف مادة خام من تحت.', key: Key('recipeEmpty'), style: TextStyle(color: Brand.textSecondary)),
          for (var i = 0; i < rows.length; i++) Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(key: Key('recipeRow-$i'), children: [
              Expanded(child: Text(rows[i].name, style: const TextStyle(fontWeight: FontWeight.w700))),
              SizedBox(width: 130, child: TextField(
                key: Key('recipeQty-$i'),
                controller: rows[i].qty,
                keyboardType: TextInputType.number,
                textAlign: TextAlign.center,
                decoration: InputDecoration(isDense: true, labelText: rows[i].weight ? 'جرام' : 'قطعة'),
              )),
              IconButton(key: Key('recipeDel-$i'), tooltip: 'شيل المكوّن',
                onPressed: saving ? null : () => setState(() { rows[i].qty.dispose(); rows.removeAt(i); }),
                icon: const Icon(Icons.delete_outline)),
            ]),
          ),
          const SizedBox(height: 8),
          Align(alignment: AlignmentDirectional.centerStart, child: TextButton.icon(
            key: const Key('recipeAdd'),
            onPressed: saving ? null : () async {
              final picked = await pickRawMaterial(context, raw);
              if (picked == null || !mounted) return;
              setState(() => rows.add(_RecipeRow(componentId: picked['id'] as int?, name: '${picked['name']}',
                qty: 0, weight: '${picked['unitType']}' == 'WEIGHT')));
            },
            icon: const Icon(Icons.add), label: const Text('ضيف مكوّن'))),
        ]))),
        const SizedBox(height: 18),
        FilledButton.icon(
          key: const Key('recipeSave'),
          onPressed: saving || loading ? null : _save,
          icon: const Icon(Icons.save), label: Text(saving ? 'بيحفظ...' : 'حفظ الوصفة'),
          style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
        ),
        const SizedBox(height: 8),
        const Text('المكوّن لازم يكون مادة خام مسجلة في المخزن. لو اخترت مكوّن مش موجود، السيرفر بيرفض الحفظ ويقول السبب.',
          style: TextStyle(fontSize: 12, color: Brand.textSecondary)),
      ]),
    );
  }
}

/// اختيار مادة خام للمكوّن: قايمة المواد الخام المسجلة، مع بحث بالاسم.
Future<Map<String, dynamic>?> pickRawMaterial(BuildContext context, List<Map<String, dynamic>> raw) {
  var q = '';
  return showDialog<Map<String, dynamic>>(context: context, builder: (ctx) => StatefulBuilder(builder: (ctx, setS) {
    final list = [for (final r in raw) if (q.isEmpty || '${r['name']}'.contains(q)) r];
    return AlertDialog(scrollable: true,
      title: const Text('اختار مادة خام'),
      content: SizedBox(width: 460, height: 420, child: Column(children: [
        TextField(key: const Key('rawSearch'), decoration: const InputDecoration(isDense: true, prefixIcon: Icon(Icons.search), hintText: 'ابحث باسم المادة'),
          onChanged: (v) => setS(() => q = v.trim())),
        const SizedBox(height: 8),
        Expanded(child: list.isEmpty
          ? const Center(child: Text('مفيش مواد خام مسجلة. سجّلها من شاشة الأصناف الأول.', key: Key('rawNone')))
          : ListView(children: [for (final r in list) ListTile(dense: true, key: Key('raw-${r['id']}'),
              title: Text('${r['name']}'), subtitle: Text('${r['unit'] ?? ''}'),
              onTap: () => Navigator.pop(ctx, r))])),
      ])),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء'))]);
  }));
}
