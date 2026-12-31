import 'dart:async';
import 'package:flutter/material.dart';
import '../api.dart';
import '../theme.dart';

/// شاشة الكابتن على الموبايل: كل اللي «جاهز للتسليم»، وتم التسليم، ورجوع للمطبخ.
/// بتشتغل بصلاحية «تسليم الطلبات» (dining_serve)، وبنفس ألوان البرنامج.
class CaptainScreen extends StatefulWidget {
  const CaptainScreen({super.key, required this.api});
  static const double minPageWidth = 360;
  final Api api;
  @override
  State<CaptainScreen> createState() => _CaptainScreenState();
}

class _CaptainScreenState extends State<CaptainScreen> {
  List<dynamic> tickets = [];
  bool loading = true;
  String? error;
  Timer? _timer;

  @override
  void initState() { super.initState(); _load(); _timer = Timer.periodic(const Duration(seconds: 10), (_) => _load(quiet: true)); }
  @override
  void dispose() { _timer?.cancel(); super.dispose(); }

  Future<void> _load({bool quiet = false}) async {
    if (!quiet) setState(() { loading = true; error = null; });
    try {
      final rows = await widget.api.get('/kitchen/tickets') as List<dynamic>;
      // الكابتن بياخد الجاهز بس؛ اللي في المطبخ بيتابع من شاشة المطبخ
      final ready = rows.where((t) => (t as Map<String, dynamic>)['status'] == 'READY').toList();
      if (mounted) setState(() { tickets = ready; loading = false; });
    } on ApiError catch (e) {
      if (mounted) setState(() { loading = false; error = e.message; });
    }
  }

  Future<void> _act(int id, String action) async {
    try {
      await widget.api.post('/kitchen/tickets/$id/$action', {});
      await _load(quiet: true);
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  int _readyMinutes(Map<String, dynamic> t) {
    final at = DateTime.tryParse('${t['readyAt'] ?? t['startedAt'] ?? t['createdAt'] ?? ''}')?.toLocal();
    if (at == null) return 0;
    final m = DateTime.now().difference(at).inMinutes;
    return m < 0 ? 0 : m;
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (loading) const LinearProgressIndicator(minHeight: 3),
        if (error != null) Container(
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(color: const Color(0xFFFDF0EF), borderRadius: BorderRadius.circular(10), border: Border.all(color: Brand.danger)),
          child: Text(error!, style: const TextStyle(color: Brand.danger)),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(color: Brand.navy, borderRadius: BorderRadius.circular(12)),
          child: Row(children: [
            const Icon(Icons.room_service, color: Colors.white),
            const SizedBox(width: 10),
            Expanded(child: Text('جاهز للتسليم: ${tickets.length}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 17))),
            IconButton(onPressed: () => _load(), icon: const Icon(Icons.refresh, color: Colors.white), tooltip: 'تحديث'),
          ]),
        ),
        const SizedBox(height: 10),
        Expanded(child: tickets.isEmpty
            ? const Center(child: Text('مفيش طلبات جاهزة للتسليم دلوقتي.', style: TextStyle(color: Brand.textSecondary, fontSize: 16)))
            : ListView.separated(
                itemCount: tickets.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (context, k) {
                  final t = tickets[k] as Map<String, dynamic>;
                  final lines = (t['lines'] as List<dynamic>? ?? const []);
                  return Container(
                    key: Key('captain-ticket-${t['id']}'),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(color: const Color(0xFFF1FBF4), borderRadius: BorderRadius.circular(14), border: Border.all(color: Brand.ok, width: 2)),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Text('ترابيزة ${t['tableNumber']}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: Brand.navy)),
                        const Spacer(),
                        Text('جاهز من ${_readyMinutes(t)} دقيقة', style: const TextStyle(fontWeight: FontWeight.w700, color: Brand.ok)),
                      ]),
                      Text('${t['area'] ?? ''}', style: const TextStyle(fontSize: 13, color: Brand.textSecondary)),
                      const SizedBox(height: 8),
                      for (final l in lines) Padding(
                        padding: const EdgeInsets.only(bottom: 2),
                        child: Text('${l['qty']} × ${l['name']}${(l['options'] ?? '') == '' ? '' : ' (${l['options']})'}', style: const TextStyle(fontSize: 15)),
                      ),
                      const SizedBox(height: 10),
                      Row(children: [
                        Expanded(child: FilledButton.icon(
                          key: Key('captain-serve-${t['id']}'),
                          onPressed: () => _act(t['id'] as int, 'served'),
                          icon: const Icon(Icons.check_circle), label: const Text('تم التسليم'),
                          style: FilledButton.styleFrom(backgroundColor: Brand.ok, minimumSize: const Size(0, 48)),
                        )),
                        const SizedBox(width: 10),
                        Expanded(child: OutlinedButton.icon(
                          key: Key('captain-back-${t['id']}'),
                          onPressed: () => _act(t['id'] as int, 'back'),
                          icon: const Icon(Icons.undo), label: const Text('رجوع للمطبخ'),
                          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 48)),
                        )),
                      ]),
                    ]),
                  );
                },
              )),
      ]),
    );
  }
}
