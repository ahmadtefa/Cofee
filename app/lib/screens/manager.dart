import 'package:flutter/material.dart';
import '../api.dart';
import '../money.dart';
import '../theme.dart';

/// شاشة المدير: أرباح اليوم، تقرير الأصناف، فروق الجرد، وتقييمات العملاء — في مكان واحد.
/// كل رقم بيتقري من نفس التقارير اللي في السيرفر، فمافيش رقمين مختلفين لنفس الحكاية.
class ManagerScreen extends StatefulWidget {
  const ManagerScreen({super.key, required this.api});
  static const double minPageWidth = 420;
  final Api api;
  @override
  State<ManagerScreen> createState() => _ManagerScreenState();
}

class _ManagerScreenState extends State<ManagerScreen> {
  Map<String, dynamic>? day;
  Map<String, dynamic>? items;
  Map<String, dynamic>? variance;
  Map<String, dynamic>? ratings;
  bool loading = true;
  String? error;

  static String get _today {
    final d = DateTime.now();
    return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  }

  @override
  void initState() { super.initState(); _load(); }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    final from = _today;
    try {
      final results = await Future.wait([
        widget.api.get('/reports/by-day?from=$from&to=$from'),
        widget.api.get('/reports/items-summary?from=$from&to=$from&limit=5'),
        widget.api.get('/dining/variance?from=$from&to=$from'),
        widget.api.get('/dining/ratings?from=$from&to=$from'),
      ]);
      if (!mounted) return;
      setState(() {
        day = results[0] as Map<String, dynamic>?;
        items = results[1] as Map<String, dynamic>?;
        variance = results[2] as Map<String, dynamic>?;
        ratings = results[3] as Map<String, dynamic>?;
        loading = false;
      });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  int _n(dynamic v) => (v as num? ?? 0).toInt();

  @override
  Widget build(BuildContext context) {
    // /reports/by-day بيرجّع {rows, totals} — الأرقام الكبيرة من totals عشان تبقى مجموع الفترة كلها
    final today = (day?['totals'] as Map<String, dynamic>? ?? const <String, dynamic>{});
    final totals = (variance?['totals'] as Map<String, dynamic>? ?? const {});
    final shortStock = (totals['shortStock'] as Map<String, dynamic>? ?? const {});
    final top = (items?['topSelling'] as List<dynamic>? ?? const []);
    final margin = (items?['highestMargin'] as List<dynamic>? ?? const []);
    final wasted = (items?['mostWasted'] as List<dynamic>? ?? const []);
    final rateRows = (ratings?['rows'] as List<dynamic>? ?? const []);

    return RefreshIndicator(onRefresh: _load, child: ListView(padding: const EdgeInsets.all(14), children: [
      if (loading) const Padding(padding: EdgeInsets.only(bottom: 12), child: LinearProgressIndicator(minHeight: 3)),
      if (error != null) Container(
        margin: const EdgeInsets.only(bottom: 12), padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(color: const Color(0xFFFDF0EF), borderRadius: BorderRadius.circular(10), border: Border.all(color: Brand.danger)),
        child: Text(error!, style: const TextStyle(color: Brand.danger)),
      ),
      Row(children: [
        Expanded(child: _BigNumber(title: 'مبيعات اليوم', value: fmtMoney(_n(today['netPiasters'])), color: Brand.navy)),
        const SizedBox(width: 10),
        Expanded(child: _BigNumber(title: 'ربح اليوم', value: fmtMoney(_n(today['profitPiasters'])), color: Brand.ok)),
      ]),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(child: _BigNumber(title: 'عدد الفواتير', value: '${_n(today['count'])}', color: Brand.navy)),
        const SizedBox(width: 10),
        Expanded(child: _BigNumber(title: 'مصروفات', value: fmtMoney(_n(today['expensesPiasters'])), color: Brand.warn)),
        const SizedBox(width: 10),
        Expanded(child: _BigNumber(title: 'تقييم العملاء', value: '${ratings?['average'] ?? 0} من ٥', color: Brand.ok)),
      ]),
      const SizedBox(height: 16),
      _Section(title: 'تقرير الأصناف', children: [
        _LineList(title: 'الأكثر مبيعًا', rows: [for (final r in top) ('${r['name']}', '${r['qty']} — ${fmtMoney(_n(r['totalPiasters']))}')]),
        _LineList(title: 'أعلى هامش', rows: [for (final r in margin) ('${r['name']}', '${r['marginPct']}٪')]),
        _LineList(title: 'أكتر هالك', rows: [for (final r in wasted) ('${r['name']}', '${r['qty']} — ${fmtMoney(_n(r['costPiasters']))}')], empty: 'مفيش هالك مسجّل النهاردة'),
      ]),
      const SizedBox(height: 16),
      _Section(title: 'فروق الجرد', children: [
        _kv('فقد متوقع (سماحية الهالك)', fmtMoney(_n(totals['expectedLossValuePiasters']))),
        _kv('فرق غير مفسَّر', fmtMoney(_n(totals['unexplainedValuePiasters'])), warn: _n(totals['unexplainedValuePiasters']) > 0),
        _kv('استهلاك بدون رصيد', '${_n(shortStock['moves'])} حركة — ${fmtMoney(_n(shortStock['valuePiasters']))}'),
        if ((shortStock['items'] as List<dynamic>? ?? const []).isNotEmpty)
          Padding(padding: const EdgeInsets.only(top: 4), child: Text('أصناف: ${(shortStock['items'] as List<dynamic>).join('، ')}', style: const TextStyle(fontSize: 12, color: Brand.textSecondary))),
      ]),
      const SizedBox(height: 16),
      _Section(title: 'تقييمات العملاء (${ratings?['count'] ?? 0})', children: [
        if (rateRows.isEmpty) const Text('مفيش تقييمات النهاردة.', style: TextStyle(color: Brand.textSecondary))
        else for (final r in rateRows.take(5))
          _kv('ترابيزة ${r['tableNumber']} — ${'★' * _n(r['stars'])}', '${r['note'] ?? ''}'),
      ]),
    ]));
  }
}

class _BigNumber extends StatelessWidget {
  const _BigNumber({required this.title, required this.value, required this.color});
  final String title, value;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: color, width: 2)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 12, color: Brand.textSecondary, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(value, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: color)),
        ]),
      );
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.children});
  final String title;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0xFFD5DAE3))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: Brand.navy)),
          const SizedBox(height: 8),
          ...children,
        ]),
      );
}

class _kv extends StatelessWidget {
  const _kv(this.k, this.v, {this.warn = false});
  final String k, v;
  final bool warn;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [
          Expanded(child: Text(k, style: const TextStyle(fontWeight: FontWeight.w700))),
          Text(v, style: TextStyle(fontWeight: FontWeight.w800, color: warn ? Brand.danger : Brand.navy)),
        ]),
      );
}

class _LineList extends StatelessWidget {
  const _LineList({required this.title, required this.rows, this.empty = 'مفيش بيانات'});
  final String title;
  final List<(String, String)> rows;
  final String empty;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: Brand.textSecondary)),
          if (rows.isEmpty) Text(empty, style: const TextStyle(fontSize: 12, color: Brand.textSecondary))
          else for (final r in rows.take(5))
            Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: Row(children: [
              Expanded(child: Text(r.$1, overflow: TextOverflow.ellipsis)),
              Text(r.$2, style: const TextStyle(fontWeight: FontWeight.w700)),
            ])),
        ]),
      );
}
