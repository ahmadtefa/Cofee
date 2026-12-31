import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/manager.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// شاشة المدير: أرباح اليوم وتقرير الأصناف والفروق والتقييمات في مكان واحد.
class _FakeApi extends Api {
  _FakeApi() : super('http://unused');
  final List<String> asked = [];
  @override
  Future<dynamic> get(String p, {Duration? timeout}) async {
    asked.add(p);
    if (p.startsWith('/reports/by-day')) {
      // نفس شكل السيرفر: rows يوم بيوم، وtotals مجموع الفترة
      return {
        'rows': [{'day': '2026-12-31', 'count': 12, 'netPiasters': 125000, 'profitPiasters': 45000, 'expensesPiasters': 8000}],
        'totals': {'count': 12, 'netPiasters': 125000, 'profitPiasters': 45000, 'expensesPiasters': 8000},
      };
    }
    if (p.startsWith('/reports/items-summary')) {
      return {
        'topSelling': [{'name': 'شاي', 'qty': 20, 'totalPiasters': 30000}],
        'highestMargin': [{'name': 'شاي', 'marginPct': 67}],
        'mostWasted': [{'name': 'مياه', 'qty': 3, 'costPiasters': 600}],
      };
    }
    if (p.startsWith('/dining/variance')) {
      return {'totals': {'expectedLossValuePiasters': 1200, 'unexplainedValuePiasters': 0, 'shortStock': {'moves': 2, 'valuePiasters': 900, 'items': ['بن']}}};
    }
    if (p.startsWith('/dining/ratings')) {
      return {'count': 2, 'average': 4.5, 'rows': [{'tableNumber': 3, 'stars': 5, 'note': 'ممتاز'}]};
    }
    return null;
  }
}

void main() {
  testWidgets('بتجمع أرباح اليوم وتقرير الأصناف والفروق والتقييمات', (t) async {
    final api = _FakeApi();
    await t.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: Scaffold(body: ManagerScreen(api: api)))));
    await t.pumpAndSettle();

    expect(find.text('مبيعات اليوم'), findsOneWidget);
    expect(find.text('1,250.00'), findsOneWidget); // صافي المبيعات
    expect(find.text('450.00'), findsOneWidget); // الربح
    expect(find.text('تقرير الأصناف'), findsOneWidget);
    expect(find.text('شاي'), findsWidgets);
    // باقي الأقسام تحت، فبننزل لها
    await t.drag(find.byType(ListView), const Offset(0, -600));
    await t.pumpAndSettle();
    expect(find.text('فروق الجرد'), findsOneWidget);
    expect(find.textContaining('استهلاك بدون رصيد'), findsOneWidget);
    await t.drag(find.byType(ListView), const Offset(0, -600));
    await t.pumpAndSettle();
    expect(find.textContaining('تقييمات العملاء (2)'), findsOneWidget);
    expect(find.textContaining('ترابيزة 3'), findsOneWidget);
    // الأربع تقارير اتطلبت فعلًا
    expect(api.asked.where((p) => p.startsWith('/reports/by-day')).length, 1);
    expect(api.asked.where((p) => p.startsWith('/dining/ratings')).length, 1);
  });
}
