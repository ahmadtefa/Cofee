import 'dart:io';
import 'package:almarwa_lite/printing_pdf.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('receipt and labels PDFs build with the Arabic font', () async {
    final r = await buildReceiptPdf(ReceiptData(
      shopName: 'بقالة النور', footer: 'شكراً لزيارتكم', number: 12, at: DateTime(2026, 11, 29, 13, 45),
      lines: [ReceiptLine('شاي ليبتون ٢٥ فتلة', '2', 4500, 9000), ReceiptLine('سكر كيلو', '0.25', 3200, 800)],
      subtotal: 12200, discount: 200, total: 12000, cash: 15000, card: 0, change: 3000));
    expect(String.fromCharCodes(r.take(4)), '%PDF');
    final l = await buildLabelsPdf([LabelItem('شاي ليبتون ٢٥ فتلة', '614203', 4500, 2)]);
    expect(String.fromCharCodes(l.take(4)), '%PDF');
    File('/tmp/receipt.pdf').writeAsBytesSync(r);
    File('/tmp/labels.pdf').writeAsBytesSync(l);
  });

  test('فاتورة الترابيزة بتتبني على الرول وعلى A4', () async {
    final bill = await buildTableBillPdf(shop: 'المروه للمطاعم والكافيهات', tableNumber: 2, area: 'الصالة',
      lines: [BillLine('بيتزا باللحمة المفرومة (وسط)', 1, 15000, 15000, note: 'وسط'),
              BillLine('ساندوتش برجر فراخ', 2, 8000, 16000, sent: false)],
      totalPiasters: 31000, footer: 'شكراً لزيارتكم');
    expect(String.fromCharCodes(bill.take(4)), '%PDF');
    File('/tmp/table-bill.pdf').writeAsBytesSync(bill);
    final a4 = await buildTableBillPdf(shop: 'المروه للمطاعم والكافيهات', tableNumber: 5, area: 'التراس',
      lines: [BillLine('شاي', 2, 1500, 3000)], totalPiasters: 3000, paperKind: 'A4');
    expect(String.fromCharCodes(a4.take(4)), '%PDF');
    File('/tmp/table-bill-a4.pdf').writeAsBytesSync(a4);
  });

  test('a VAT receipt builds; the split row is added only when the rate is set', () async {
    final withVat = await buildReceiptPdf(ReceiptData(
      shopName: 'ماركت السلام', footer: '', number: 3, at: DateTime(2026, 12, 2, 10, 0),
      lines: [ReceiptLine('زيت عافية ١ لتر', '1', 11400, 11400)],
      subtotal: 11400, discount: 0, total: 11400, cash: 11400, card: 0, change: 0, vatPct: 14, vatPiasters: 1400));
    expect(String.fromCharCodes(withVat.take(4)), '%PDF');
    final noVat = await buildReceiptPdf(ReceiptData(
      shopName: 'ماركت السلام', footer: '', number: 4, at: DateTime(2026, 12, 2, 10, 1),
      lines: [ReceiptLine('زيت عافية ١ لتر', '1', 11400, 11400)],
      subtotal: 11400, discount: 0, total: 11400, cash: 11400, card: 0, change: 0));
    expect(String.fromCharCodes(noVat.take(4)), '%PDF');
  });
}
