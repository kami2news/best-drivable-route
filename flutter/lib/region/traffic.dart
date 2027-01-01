// 混雑の遅れ（prep/traffic.js、DEC-033・037・060）。全国道路・街路交通情勢調査の旅行速度から作った表を区間に重ねる。
// 路線名の対応と休みの日の決まりは prep/traffic.js と同じ。変えるときは両方を直す（test/region_test.dart が食い違いを見つける）
import 'package:unorm_dart/unorm_dart.dart' show nfkc;

import '../engine/core.dart';
import 'util.dart';

const trafficPeriods = {'free': '空いている（早朝・夜）', 'day': '平日の昼間', 'peak': '平日の朝夕（混む時間）'};

/// 高速道路の名前の対応（上から順に見る。関東の外の一覧を先に当てる）
const _kanto = [
  r'新東名', r'東名高速', r'富士吉田線|^中央自動車道', r'東京外環', r'新空港', r'富津館山', r'東関東', r'館山自動車道', r'常磐', r'関越', r'東北(縦貫)?自動車道', r'都心環状', r'八重洲', r'羽田線', r'台場線',
  r'上野線', r'横羽線', r'三ツ沢線', r'中央環状線', r'川口線', r'狩場線', r'大黒線', r'晴海線', r'神奈川6号川崎線', r'北西線', r'横浜北線', r'目黒線', r'渋谷線', r'新宿線', r'池袋線', r'湾岸線', r'三郷線',
  r'向島線', r'小松川線', r'深川線', r'横浜新道', r'新湘南', r'箱根新道', r'西湘', r'東金道路', r'銚子連絡', r'真鶴道路', r'京葉道路', r'保土ヶ谷', r'横浜横須賀', r'小田原厚木', r'アクアライン連絡|アクア連絡',
  r'アクアライン', r'第三京浜', r'圏央道|首都圏中央連絡|468号', r'三浦縦貫',
];
const _japan = [
  ('ngo', r'名古屋(市道|都市)?高速|愛知県道高速'), ('fkk', r'福岡(都市)?高速'), ('ktq', r'北九州(都市)?高速'), ('hs-kitakobe', r'北神戸線'), ('hs-yamate', r'神戸山手線'),
  ('hs-kobe', r'阪神高速3号|高速(大阪|神戸)西宮線'), ('hs-ikeda', r'池田線'), ('hs-moriguchi', r'守口線'), ('hs-higashiosaka', r'東大阪線'), ('hs-matsubara', r'松原線'),
  ('hs-sakai', r'堺線'), ('hs-nishiosaka', r'西大阪線'), ('hs-osakako', r'大阪港線'), ('hs-yodogawa', r'淀川左岸線'), ('hs-yamatogawa', r'大和川線'),
  ('hs-loop', r'阪神高速1号環状線|高速大阪環状線'), ('shinmeishin', r'新名神'), ('meishin', r'名神高速'), ('kyoto2', r'第二京阪'), ('keiji', r'京滋'),
  ('kinkido', r'近畿自動車道(?!伊勢|敦賀|紀勢|名古屋)'), ('hanwa', r'阪和'), ('nishimeihan', r'^西名阪'), ('higashimeihan', r'^東名阪'), ('meini', r'名古屋第二環状'),
  ('isewangan', r'伊勢湾岸'), ('tokaikanjo', r'東海環状'), ('tokaihokuriku', r'東海北陸'), ('ise', r'伊勢自動車道'), ('chugoku', r'中国自動車道'), ('sanyo', r'山陽自動車道'),
  ('dai2shinmei', r'第二神明'), ('dai2hanna', r'第二阪奈'), ('minamihanna', r'南阪奈'), ('keinawa', r'京奈和|京奈道路'), ('kyototanba', r'京都丹波|京都縦貫'),
  ('honshi', r'神戸淡路鳴門|国道28号\(本四|国道28号（本四'), ('maizuru', r'舞鶴若狭'), ('sakaisenboku', r'堺泉北'), ('kanku', r'関西空港'), ('higashikyushu', r'東九州'),
  ('kyushu', r'九州縦貫|九州自動車道|宮崎自動車道'), ('kyushuodan', r'九州横断|長崎自動車道|大分自動車道'), ('kanmon', r'関門'), ('doo', r'道央自動車道'), ('doto', r'道東自動車道'),
  ('sasson', r'札樽'), ('shiribeshi', r'後志'), ('hidaka', r'日高自動車道|日高道'), ('sendaitobu', r'仙台東部'), ('sendainanbu', r'仙台南部'), ('sendaihokubu', r'仙台北部'),
  ('sanriku', r'三陸'), ('yamagata', r'^山形自動車道'), ('hokuriku', r'北陸自動車道'), ('banetsu', r'磐越'), ('joshinetsu', r'上信越'), ('nagano', r'長野自動車道'),
  ('kitakanto', r'北関東'), ('hachinohe', r'八戸'), ('akita', r'秋田自動車道'), ('nagoyaseto', r'名古屋瀬戸'), ('chita', r'知多半島道路|半田南知多公園線|名古屋半田線'),
];
final _kantoRe = [for (final x in _kanto) RegExp(x)];
final _japanRe = [for (final x in _japan) (x.$1, RegExp(x.$2))];

final _keyMemo = <String, String?>{};
String? expresswayKey(String? name) => _keyMemo.putIfAbsent(name ?? '', () {
  final s = nfkc(name ?? '');
  for (final (id, re) in _japanRe) {
    if (re.hasMatch(s)) return 'x:$id';
  }
  final i = _kantoRe.indexWhere((re) => re.hasMatch(s));
  return i < 0 ? null : 'e$i';
});

const _classKey = {'national': '*n', 'prefectural': '*p', 'major_local': '*p', 'municipal': '*p', 'residential': '*p'};
const residentialShare = 0.5;
final _no = RegExp(r'(\d+)号');
final _refMemo = <String, List<String>>{};
List<String> _refKeys(String ref) => _refMemo.putIfAbsent(ref, () => [for (final m in _no.allMatches(nfkc(ref))) '${ref.contains('国道') ? 'n' : 'p'}${int.parse(m[1]!)}']);

/// 区間に当てはまる表の見出し（細かい順）
List<String> trafficKeys(J link) {
  final cls = link['roadClass'];
  if (cls == 'expressway' || cls == 'motorway') {
    final k = link['ramp'] == true ? null : expresswayKey(link['name'] as String?);
    return [?k];
  }
  final key = _classKey[cls];
  if (key == null) return const [];
  return [if (cls != 'municipal' && cls != 'residential') ..._refKeys('${link['ref'] ?? ''}'), key];
}

/// 時間帯に合わせて、区間に混雑の遅れ（trafficS、秒）を付ける。free のときは外す。付けた区間の数を返す
int applyTraffic(List<J> nodes, List<J> links, List<double> origin, J? table, String period) {
  final col = const {'day': 0, 'peak': 1}[period];
  var n = 0;
  final byId = col == null || table == null ? const <String, J>{} : {for (final nd in nodes) nd['id'] as String: nd};
  final cells = table?['cells'] as Map?, groups = table?['groups'] as List?, kx = mLonAt(origin[1]);
  for (final l in links) {
    l.remove('trafficS');
    if (col == null || table == null) continue;
    final keys = trafficKeys(l);
    if (keys.isEmpty) continue;
    final a = byId[l['from']]!, b = byId[l['to']]!, z = table['z'] as int;
    final lon = origin[0] + (d(a['x']) + d(b['x'])) / 2 / kx, lat = origin[1] + (d(a['y']) + d(b['y'])) / 2 / mLat;
    final cell = cells!['${tileX(z, lon)}-${tileY(z, lat)}'] as Map?;
    if (cell == null) continue;
    final k = keys.where((x) => cell[x] != null).firstOrNull;
    if (k == null) continue;
    final v = d((groups![cell[k] as int] as List)[col]);
    final s = jsRound(v * (l['roadClass'] == 'residential' ? residentialShare : 1) * d(l['lengthM']) / 100) / 10;
    if (s > 0) {
      l['trafficS'] = s;
      n++;
    }
  }
  return n;
}

const _fixed = {'1/1', '2/11', '2/23', '4/29', '5/3', '5/4', '5/5', '8/11', '11/3', '11/23'};
const _monday = [(1, 2), (7, 3), (9, 3), (10, 2)]; // [月, 第何月曜]

bool _isNationalDay(DateTime t) {
  int eq(double c) => (c + 0.242194 * (t.year - 1980) - ((t.year - 1980) / 4).floor()).floor();
  return _fixed.contains('${t.month}/${t.day}') ||
      (t.weekday == DateTime.monday && _monday.any((m) => m.$1 == t.month && (t.day / 7).ceil() == m.$2)) ||
      (t.month == 3 && t.day == eq(20.8431)) ||
      (t.month == 9 && t.day == eq(23.2488));
}

/// 平日の調査が当てはまらない日か: 土日・祝日・年末年始（DEC-060）
bool isRestDay(DateTime t) {
  DateTime at(int k) => DateTime(t.year, t.month, t.day + k);
  if (t.weekday >= DateTime.saturday || (t.month == 12 && t.day >= 29) || (t.month == 1 && t.day <= 3) || _isNationalDay(t)) return true;
  if (_isNationalDay(at(-1)) && _isNationalDay(at(1))) return true;
  for (var k = -1; _isNationalDay(at(k)); k--) {
    if (at(k).weekday == DateTime.sunday) return true; // 振替休日
  }
  return false;
}

/// 時刻の時間帯（朝夕・昼間・空いている）
String periodAt(DateTime t) {
  final h = t.hour;
  if (isRestDay(t)) return h >= 9 && h < 19 ? 'day' : 'free';
  return (h >= 7 && h < 9) || (h >= 17 && h < 19) ? 'peak' : (h >= 9 && h < 17 ? 'day' : 'free');
}
