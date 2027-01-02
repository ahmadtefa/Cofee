import 'dart:convert';
import 'dart:io';

import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/restaurant.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

/// إدارة أقسام الترابيزات من **جوه شاشة الترابيزات** (أحمد، ١ يناير: «فى قسم الترابيزات
/// مفيش انى اعمل قسم جديد»).
///
/// الردود اللي التست بيشتغل عليها من `test/fixtures/*.json` اللي بيولّدها
/// `backend/tools/capture-contract.mjs` من سيرفر حقيقي — مش مكتوبة بإيد.
dynamic fixture(String name) => jsonDecode(File('test/fixtures/$name.json').readAsStringSync());

class _AreasApi extends Api {
  _AreasApi({this.busyInFirstArea = false}) : super('http://unused') { role = 'OWNER'; }
  final bool busyInFirstArea;
  final List<Map<String, dynamic>> calls = [];
  int nextId = 90;

  @override
  Future<dynamic> get(String p, {Duration? timeout}) async {
    if (p == '/dining/cards-link') {
      calls.add({'method': 'GET', 'path': p});
      return {'url': 'http://192.168.1.7:3200/cards?k=cards-key-1', 'host': '192.168.1.7', 'port': 3200, 'tables': 6};
    }
    if (p == '/dining/tables') {
      final rows = fixture('dining-tables') as List;
      if (!busyInFirstArea) {
        // نفس الشكل الحقيقي، بس من غير ترابيزة مشغولة — عشان نجرّب الحذف
        return [
          for (final a in rows)
            {
              ...Map<String, dynamic>.from(a as Map),
              'tables': [
                for (final t in (a['tables'] as List))
                  {...Map<String, dynamic>.from(t as Map), 'busy': false, 'sessionId': null},
              ],
            },
        ];
      }
      return rows;
    }
    throw ApiError('مسار مش متوقع: $p', 404);
  }

  @override
  Future<dynamic> post(String p, [Object? b, Duration? timeout]) async {
    calls.add({'method': 'POST', 'path': p, 'body': b});
    if (p == '/dining/areas') return {'id': nextId++};
    return {'ok': true};
  }

  @override
  Future<dynamic> put(String p, Object b) async {
    calls.add({'method': 'PUT', 'path': p, 'body': b});
    return {'ok': true};
  }

  @override
  Future<dynamic> delete(String p) async {
    calls.add({'method': 'DELETE', 'path': p});
    return {'ok': true};
  }
}

void main() {
  Future<void> pump(WidgetTester t, _AreasApi api) async {
    t.view.physicalSize = const Size(1280, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      locale: const Locale('ar'), supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: Scaffold(body: TablesScreen(api: api)),
    ));
    await t.pumpAndSettle();
  }

  testWidgets('زرار «كروت QR» بيجيب لينك الشبكة من السيرفر (مش localhost)', (t) async {
    final api = _AreasApi();
    await pump(t, api);
    expect(find.byKey(const Key('printTableCards')), findsOneWidget);
    await t.tap(find.byKey(const Key('printTableCards')));
    await t.pumpAndSettle();
    final got = api.calls.firstWhere((c) => c['method'] == 'GET' && c['path'] == '/dining/cards-link');
    expect(got['path'], '/dining/cards-link');
  });

  testWidgets('قسم جديد: الاسم وعدد الترابيزات بيتحفظوا من نفس الشاشة', (t) async {
    final api = _AreasApi();
    await pump(t, api);
    expect(find.byKey(const Key('addArea')), findsOneWidget);
    await t.tap(find.byKey(const Key('addArea')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('areaName')), findsOneWidget);
    await t.enterText(find.byKey(const Key('areaName')), 'الروف');
    await t.enterText(find.byKey(const Key('areaTables')), '6');
    await t.tap(find.byKey(const Key('saveArea')));
    await t.pumpAndSettle();

    final created = api.calls.firstWhere((c) => c['path'] == '/dining/areas');
    expect((created['body'] as Map)['name'], 'الروف');
    final counted = api.calls.firstWhere((c) => '${c['path']}'.endsWith('/tables-count'));
    expect('${counted['path']}', '/dining/areas/90/tables-count');
    expect((counted['body'] as Map)['count'], 6);
  });

  testWidgets('تعديل قسم موجود: الاسم بيتغير وعدد الترابيزات بيتحفظ', (t) async {
    final api = _AreasApi();
    await pump(t, api);
    await t.tap(find.byKey(const Key('editArea')));
    await t.pumpAndSettle();
    expect(find.text('تعديل قسم'), findsOneWidget);
    await t.enterText(find.byKey(const Key('areaName')), 'الصالة الكبيرة');
    await t.enterText(find.byKey(const Key('areaTables')), '14');
    await t.tap(find.byKey(const Key('saveArea')));
    await t.pumpAndSettle();

    final renamed = api.calls.firstWhere((c) => c['method'] == 'PUT');
    expect('${renamed['path']}', '/dining/areas/1');
    expect((renamed['body'] as Map)['name'], 'الصالة الكبيرة');
    final counted = api.calls.firstWhere((c) => '${c['path']}'.endsWith('/tables-count'));
    expect((counted['body'] as Map)['count'], 14);
  });

  testWidgets('حذف قسم فاضي: بيتحذف بعد تأكيد', (t) async {
    final api = _AreasApi();
    await pump(t, api);
    await t.tap(find.byKey(const Key('editArea')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('deleteArea')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('confirmDeleteArea')));
    await t.pumpAndSettle();
    final dels = api.calls.where((c) => c['method'] == 'DELETE').map((c) => '${c['path']}').toList();
    // نداء واحد للقسم: السيرفر بيمسح ترابيزاته معاه
    expect(dels, ['/dining/areas/1']);
  });

  testWidgets('قسم فيه ترابيزة عليها حساب مفتوح: زرار الحذف مقفول', (t) async {
    final api = _AreasApi(busyInFirstArea: true);
    await pump(t, api);
    await t.tap(find.byKey(const Key('editArea')));
    await t.pumpAndSettle();
    final btn = t.widget<TextButton>(find.byKey(const Key('deleteArea')));
    expect(btn.onPressed, isNull);
    expect(find.textContaining('عليها حساب مفتوح'), findsOneWidget);
  });
}
