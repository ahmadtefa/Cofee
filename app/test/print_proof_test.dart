// أوراق الطباعة زي ما بتطلع من البرنامج بالحرف: إيصال البيع على رول ٨٠ مم، فاتورة الترابيزة،
// وملصق الباركود ٥٠×٣٠ مم. الملفات بتتكتب على القرص لما SHOT_DIR يتحدد (زي كشف الحساب)،
// والـCI بيرفعهم كأثر — عشان أحمد يقارنهم بالورق اللي طالع من طابعته.
import 'dart:io';

import 'package:almarwa_lite/printing_pdf.dart';
import 'package:flutter_test/flutter_test.dart';

ReceiptData _receipt({String kind = 'ROLL', int mm = 80}) => ReceiptData(
      shopName: 'كافيه المروه',
      footer: 'شكرًا لزيارتكم — نسعد بخدمتكم',
      number: 1,
      at: DateTime(2027, 1, 2, 21, 15),
      lines: [
        ReceiptLine('كابتشينو (وسط)', '2', 5000, 10000),
        ReceiptLine('بيتزا باللحمة المفرومة', '1', 15000, 15000),
        ReceiptLine('ساندوتش شاورما فراخ', '1', 7000, 7000),
        ReceiptLine('تذكرة لعب ٦٠ دقيقة', '2', 5000, 10000),
      ],
      subtotal: 42000,
      discount: 2000,
      total: 40000,
      cash: 50000,
      card: 0,
      change: 10000,
      address: 'شارع الجمهورية، المنيا',
      phone: '01001234567',
      cashier: 'محمود',
      paperMm: mm,
      paperKind: kind,
      vatPct: 14,
      vatPiasters: 4912,
    );

void main() {
  // مكتبات الطباعة بتقرا خطوط من assets، وده محتاج binding متفعل قبل أول PDF
  TestWidgetsFlutterBinding.ensureInitialized();

  test('أوراق الطباعة: إيصال رول ٨٠ مم + فاتورة ترابيزة + ملصق باركود', () async {
    final receipt = await buildReceiptPdf(_receipt());
    expect(receipt.length, greaterThan(1000));

    final bill = await buildTableBillPdf(
      shop: 'كافيه المروه',
      tableNumber: 4,
      area: 'الصالة',
      lines: [
        BillLine('كابتشينو', 2, 5000, 10000, options: 'وسط، سكر خفيف'),
        BillLine('بيتزا باللحمة المفرومة', 1, 15000, 15000),
        BillLine('كول سلو', 1, 4000, 4000),
      ],
      totalPiasters: 29000,
      footer: 'الأسعار تشمل الضريبة',
    );
    expect(bill.length, greaterThan(1000));

    final labels = await buildLabelsPdf([LabelItem('كابتشينو', '10023', 5000, 2)]);
    expect(labels.length, greaterThan(1000));

    final a4 = await buildReceiptPdf(_receipt(kind: 'A4', mm: 210));
    expect(a4.length, greaterThan(1000));

    final dir = Platform.environment['SHOT_DIR'];
    if (dir != null && dir.isNotEmpty) {
      Directory(dir).createSync(recursive: true);
      File('$dir/print-receipt-80mm.pdf').writeAsBytesSync(receipt);
      File('$dir/print-table-bill-80mm.pdf').writeAsBytesSync(bill);
      File('$dir/print-label-50x30.pdf').writeAsBytesSync(labels);
      File('$dir/print-receipt-a4.pdf').writeAsBytesSync(a4);
    }
  });
}
