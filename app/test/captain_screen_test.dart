import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/captain.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// شاشة الكابتن: بتوري الجاهز للتسليم بس، وفيها «تم التسليم» و«رجوع للمطبخ».
class _FakeApi extends Api {
  _FakeApi() : super('http://unused');
  final List<String> calls = [];
  @override
  Future<dynamic> get(String p, {Duration? timeout}) async => [
        {'id': 11, 'tableNumber': 4, 'area': 'الصالة', 'status': 'READY', 'readyAt': DateTime.now().subtract(const Duration(minutes: 3)).toIso8601String(),
          'lines': [{'qty': 1, 'name': 'شاي', 'options': 'سكر زيادة'}]},
        {'id': 12, 'tableNumber': 5, 'area': 'الصالة', 'status': 'PREPARING', 'startedAt': DateTime.now().toIso8601String(),
          'lines': [{'qty': 2, 'name': 'قهوة', 'options': ''}]},
      ];
  @override
  Future<dynamic> post(String p, [Object? b, Duration? timeout]) async {
    calls.add(p);
    return {'ok': true};
  }
}

void main() {
  testWidgets('بتوري الجاهز بس، و«تم التسليم» و«رجوع للمطبخ» بيبعتوا الصح', (t) async {
    final api = _FakeApi();
    await t.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: Scaffold(body: CaptainScreen(api: api)))));
    await t.pumpAndSettle();

    expect(find.text('جاهز للتسليم: 1'), findsOneWidget);
    expect(find.text('ترابيزة 4'), findsOneWidget);
    expect(find.text('ترابيزة 5'), findsNothing); // اللي لسه بيتجهز مش هنا
    expect(find.textContaining('سكر زيادة'), findsOneWidget);

    await t.tap(find.byKey(const Key('captain-serve-11')));
    await t.pumpAndSettle();
    expect(api.calls, contains('/kitchen/tickets/11/served'));

    await t.tap(find.byKey(const Key('captain-back-11')));
    await t.pumpAndSettle();
    expect(api.calls, contains('/kitchen/tickets/11/back'));
  });
}
