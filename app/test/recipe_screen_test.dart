import 'dart:convert';
import 'dart:io';

import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/recipe.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// شاشة الوصفة: بتقرا وصفة صنف حقيقية من السيرفر (app/test/fixtures/item-recipe.json،
/// مولّدة بـbackend/tools/capture-contract.mjs) وبتعدّلها وبتتحفظ على نفس المسار.
dynamic fixture(String n) => jsonDecode(File('test/fixtures/$n.json').readAsStringSync());

class _Api extends Api {
  _Api() : super('http://unused');
  Map<String, dynamic>? saved;
  @override
  Future<dynamic> get(String p, {Duration? timeout}) async {
    if (p.endsWith('/recipe')) return fixture('item-recipe');
    if (p == '/items') return fixture('items');
    throw ApiError('مسار مش متوقع: $p', 404);
  }

  @override
  Future<dynamic> put(String p, Object b) async {
    saved = {'path': p, 'body': b};
    final r = Map<String, dynamic>.from(fixture('item-recipe') as Map);
    return r;
  }
}

void main() {
  testWidgets('بتعرض مكونات الوصفة الحقيقية بأسمائها وكمياتها', (t) async {
    final api = _Api();
    t.view.physicalSize = const Size(1100, 1600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: RecipeScreen(api: api, itemId: 165, itemName: 'آيس كريم — كوب')));
    await t.pumpAndSettle();

    final real = fixture('item-recipe') as Map;
    final parts = (real['parts'] as List).cast<Map<String, dynamic>>();
    expect(parts, isNotEmpty, reason: 'السيرفر بيرجّع مكونات للصنف ده');
    for (var i = 0; i < parts.length; i++) {
      final c = parts[i]['component'] as Map;
      expect(find.text('${c['name']}'), findsOneWidget, reason: 'مكوّن ${c['name']} مالوش صف');
      final f = find.byKey(Key('recipeQty-$i'));
      expect(f, findsOneWidget);
      expect(t.widget<TextField>(f).controller?.text, '${parts[i]['qtyPerUnit']}');
    }
  });

  testWidgets('تعديل كمية والحفظ بيبعت المكونات على PUT /items/:id/recipe', (t) async {
    final api = _Api();
    t.view.physicalSize = const Size(1100, 1600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: RecipeScreen(api: api, itemId: 165, itemName: 'آيس كريم — كوب')));
    await t.pumpAndSettle();

    await t.enterText(find.byKey(const Key('recipeQty-0')), '150');
    await t.tap(find.byKey(const Key('recipeSave')));
    await t.pumpAndSettle();

    expect(api.saved?['path'], '/items/165/recipe');
    final parts = ((api.saved?['body'] as Map)['parts'] as List).cast<Map<String, dynamic>>();
    expect(parts.first['qtyPerUnit'], 150);
  });

  testWidgets('كمية فاضية أو صفر مايتحفظش وبيقول السبب', (t) async {
    final api = _Api();
    t.view.physicalSize = const Size(1100, 1600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: RecipeScreen(api: api, itemId: 165, itemName: 'آيس كريم — كوب')));
    await t.pumpAndSettle();

    await t.enterText(find.byKey(const Key('recipeQty-0')), '0');
    await t.tap(find.byKey(const Key('recipeSave')));
    await t.pumpAndSettle();
    expect(find.textContaining('كميته مش صحيحة'), findsOneWidget);
    expect(api.saved, isNull);
  });
}
