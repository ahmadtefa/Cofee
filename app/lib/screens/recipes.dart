import 'package:flutter/material.dart';

import '../api.dart';
import '../money.dart';
import '../theme.dart';
import 'recipe.dart';

/// شاشة «الوصفات»: كل وصفات المحل في قايمة واحدة.
///
/// ليه؟ لأن الوصفة كانت متوصلة بكارت الصنف بس، وصاحب المحل عايز مكان منفصل يشوف فيه
/// كل الوصفات وتكلفتها وربحها والمحطة اللي رايحة عليها (مطبخ/بار) من غير ما يفتح صنف صنف.
/// الشاشة بتقرا من `GET /recipes`، والتعديل بيفتح نفس شاشة الوصفة القديمة (`RecipeScreen`).
class RecipesScreen extends StatefulWidget {
  const RecipesScreen({super.key, required this.api});
  final Api api;
  @override
  State<RecipesScreen> createState() => _RecipesScreenState();
}

class _RecipesScreenState extends State<RecipesScreen> {
  List<Map<String, dynamic>> rows = const [];
  List<Map<String, dynamic>> all = const [];
  bool loading = true;
  bool withEmpty = false;
  String? error;
  final q = TextEditingController();
  int? cat;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    q.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      final r = await widget.api.get('/recipes${withEmpty ? '?all=1' : ''}');
      final list = (r is Map ? r['rows'] : r) as List? ?? const [];
      setState(() {
        all = [for (final x in list) Map<String, dynamic>.from(x as Map)];
        rows = all;
        loading = false;
      });
    } catch (e) {
      setState(() { loading = false; error = '$e'; });
    }
  }

  List<Map<String, dynamic>> get shown {
    final text = q.text.trim();
    return all.where((r) {
      if (cat != null && r['categoryId'] != cat) return false;
      if (text.isEmpty) return true;
      final name = '${r['name'] ?? ''}';
      final en = '${r['nameEn'] ?? ''}';
      return name.contains(text) || en.toLowerCase().contains(text.toLowerCase());
    }).toList();
  }

  static String stationLabel(Object? s) => s == 'KITCHEN' ? 'مطبخ' : (s == 'DRINKS' ? 'بار' : 'بدون محطة');

  Future<void> _open(Map<String, dynamic> row) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RecipeScreen(
      api: widget.api, itemId: row['id'] as int, itemName: '${row['name']}')));
    if (mounted) _load();
  }

  /// «وصفة جديدة»: بنختار صنف بيتباع مالوش وصفة، وبعدين نفس شاشة الوصفة.
  Future<void> _newRecipe() async {
    final items = await widget.api.get('/items');
    final list = (items is Map ? items['items'] : items) as List? ?? const [];
    final withRecipe = {for (final r in all) r['id']};
    final candidates = <Map<String, dynamic>>[];
    for (final raw in list) {
      final i = Map<String, dynamic>.from(raw as Map);
      if ('${i['kind']}' == 'RAW') continue;      // المواد الخام مالهاش وصفة
      if (withRecipe.contains(i['id'])) continue; // عندها وصفة خلاص
      candidates.add(i);
    }
    if (!mounted) return;
    final picked = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('وصفة جديدة: اختار الصنف'),
        content: SizedBox(width: 380, height: 420, child: candidates.isEmpty
          ? const Text('كل الأصناف اللي بتتباع عندها وصفة خلاص. زوّد صنف من شاشة الأصناف الأول.')
          : ListView(children: [
              for (final c in candidates)
                ListTile(key: Key('pickItem-${c['id']}'), title: Text('${c['name']}'), subtitle: Text('${fmtMoney((c['pricePiasters'] as num?)?.toInt() ?? 0)}'),
                  onTap: () => Navigator.pop(ctx, c)),
            ])),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء'))],
      ),
    );
    if (picked == null || !mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RecipeScreen(
      api: widget.api, itemId: picked['id'] as int, itemName: '${picked['name']}')));
    if (mounted) _load();
  }

  @override
  Widget build(BuildContext context) {
    final list = shown;
    final cats = <int?, String>{for (final r in all) r['categoryId'] as int?: '${r['category'] ?? 'بدون تصنيف'}'};
    return Padding(
      padding: const EdgeInsets.all(12),
      child: Column(children: [
        Row(children: [
          Expanded(child: TextField(key: const Key('recipeSearch'), controller: q,
            decoration: const InputDecoration(labelText: 'بحث باسم الصنف (عربي أو إنجليزي)', prefixIcon: Icon(Icons.search), isDense: true),
            onChanged: (_) => setState(() {}))),
          const SizedBox(width: 10),
          DropdownButton<int?>(key: const Key('recipeCat'), value: cat, hint: const Text('كل التصنيفات'),
            items: [const DropdownMenuItem<int?>(value: null, child: Text('كل التصنيفات')),
              for (final e in cats.entries) DropdownMenuItem<int?>(value: e.key, child: Text(e.value))],
            onChanged: (v) => setState(() => cat = v)),
          const SizedBox(width: 10),
          FilterChip(key: const Key('recipeWithEmpty'), label: const Text('بدون وصفة كمان'),
            selected: withEmpty, onSelected: (v) { setState(() => withEmpty = v); _load(); }),
          const SizedBox(width: 10),
          FilledButton.icon(key: const Key('newRecipe'), onPressed: _newRecipe,
            icon: const Icon(Icons.add), label: const Text('وصفة جديدة')),
          IconButton(key: const Key('recipesReload'), tooltip: 'تحديث', onPressed: _load, icon: const Icon(Icons.refresh)),
        ]),
        const SizedBox(height: 8),
        if (loading) const LinearProgressIndicator(minHeight: 3),
        if (error != null) Padding(padding: const EdgeInsets.all(8), child: Text(error!, style: const TextStyle(color: Brand.danger))),
        Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(children: [
          Text('عدد الوصفات: ${list.length}', key: const Key('recipesCount'), style: const TextStyle(fontWeight: FontWeight.w800)),
        ])),
        Expanded(child: ListView(children: [
          for (final r in list) Card(child: ListTile(
            key: Key('recipeRow-${r['id']}'),
            onTap: () => _open(r),
            title: Row(children: [
              Expanded(child: Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w700))),
              Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), color: Theme.of(context).colorScheme.surfaceContainerHighest),
                child: Text(stationLabel(r['station']), key: Key('recipeStation-${r['id']}'), style: const TextStyle(fontSize: 12))),
            ]),
            subtitle: Text('${r['category'] ?? 'بدون تصنيف'}  ·  ${r['parts']} مكوّن'),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              Text('تكلفة ${fmtMoney((r['costPiasters'] as num?)?.toInt() ?? 0)}', style: const TextStyle(fontSize: 12)),
              const SizedBox(width: 12),
              Text('بيع ${fmtMoney((r['pricePiasters'] as num?)?.toInt() ?? 0)}', style: const TextStyle(fontSize: 12)),
              const SizedBox(width: 12),
              Text('ربح ${fmtMoney((r['profitPiasters'] as num?)?.toInt() ?? 0)}',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: ((r['profitPiasters'] as num?)?.toInt() ?? 0) < 0 ? Brand.danger : Brand.ok)),
              const SizedBox(width: 8),
              const Icon(Icons.chevron_left, size: 18),
            ]),
          )),
        ])),
      ]),
    );
  }
}
