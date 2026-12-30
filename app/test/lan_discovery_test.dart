import 'package:almarwa_lite/lan_discovery.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('finds the server on the subnet, on 3200', () async {
    final asked = <String>[];
    final r = await findLanServer(subnets: ['192.168.1'], probe: (h, p) async { asked.add('$h:$p'); return h == '192.168.1.12' && p == 3200 ? 'http://$h:$p' : null; });
    expect(r, 'http://192.168.1.12:3200');
  });
  test('falls back to 3201 when 3200 is busy', () async {
    final r = await findLanServer(subnets: ['10.0.0'], probe: (h, p) async => h == '10.0.0.7' && p == 3201 ? 'http://$h:$p' : null);
    expect(r, 'http://10.0.0.7:3201');
  });
  test('returns null when nothing answers', () async {
    expect(await findLanServer(subnets: ['192.168.1'], probe: (h, p) async => null), isNull);
    expect(await findLanServer(subnets: [], probe: (h, p) async => 'x'), isNull);
  });
}
