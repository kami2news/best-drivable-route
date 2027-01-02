#!/bin/bash
# 1 つの都市圏の道路データを、元データの取り置きから最後まで作る（DEC-039）。途中で止まっても、もう一度流すと続きから。
# 使い方: tools/build-all.sh <都市圏の id> <都道府県境の Overpass JSON> <交通量調査の CSV と muni.json の場所>
# 前もって: tools/region-area.mjs（範囲）、tools/osm-extract.py（OSM）、tools/gen-jartic.py（規制）
set -e
export REGION=$1; PREF=$2; CENSUS=$3; D=data/regions/$1; T=/tmp/metro/$1; mkdir -p "$T"
step() { local mark="$T/step-$1"; shift; if [ -e "$mark" ]; then return; fi; echo "[$(date +%T)] $REGION: $*"; "$@" 2>&1 | grep -v "SQLite\|trace-warnings" | tail -n 4 | cut -c1-600; [ "${PIPESTATUS[0]}" = 0 ] && touch "$mark"; }
N="node --max-old-space-size=9000"
step osm1 node tools/gen-metro-osm-roads.mjs
step osm2 node tools/gen-metro-osm.mjs --pack-only
step osm3 node tools/gen-metro-search.mjs
step build $N tools/build-metro.mjs --no-db --minutes 600
step enrich $N tools/enrich-roads.mjs --minutes 600
step gaps $N tools/fix-gaps.mjs
step oneway $N tools/fix-oneway.mjs
# 規制データの向きの印が逆の県（福岡・群馬）や混じった県を、OpenStreetMap の向きで直す（DEC-071）
step direction $N tools/fix-direction.mjs
step exp1 $N tools/gen-expressway.mjs
step joins $N tools/fix-joins.mjs
# 図郭の境をつなぐと、一方通行のひと続きが延びて向きの食い違いが見つかるので、もう 1 回ずつ
step oneway2 $N tools/fix-oneway.mjs
step joins2 $N tools/fix-joins.mjs
step seams $N tools/fix-seams.mjs
step gaps2 $N tools/fix-gaps.mjs
step new $N tools/find-new-roads.mjs "$PREF"
# 住宅地を通るバイパスなど、横の細い道に隠れて抜けていた幹線を足す（DEC-080）。$CENSUS の場所の muni.json を使う
step mains $N tools/find-missing-mains.mjs "$CENSUS/muni.json"
# 車が通れない印の付いた道を外し、行き止まりになった端を延ばす（DEC-081）
step noaccess $N tools/fix-noaccess.mjs
step newends $N tools/extend-new-ends.mjs
step newends2 $N tools/extend-new-ends.mjs
step newends3 $N tools/extend-new-ends.mjs
step noaccess2 $N tools/fix-noaccess.mjs
step exp2 $N tools/gen-expressway.mjs
step newjoins $N tools/fix-new-joins.mjs
# 番号のない公道の抜けのうち、遠回りになる所だけを足す（DEC-082）。いまの道路網で遠回りかを測るので、ここまで作ってから流す
step plain $N tools/find-missing-mains.mjs "$CENSUS/muni.json" --plain --out "$T/plain-$REGION.json"
step detour $N tools/missing-detour.mjs "$T/plain-$REGION.json" --out "$T/plain-keep-$REGION.json"
step addplain $N tools/add-plain-roads.mjs "$T/plain-$REGION.json" "$T/plain-keep-$REGION.json"
step noaccess3 $N tools/fix-noaccess.mjs
step exp2b $N tools/gen-expressway.mjs
step newjoins2 $N tools/fix-new-joins.mjs
step plainends $N tools/fix-plain-ends.mjs
step kinks $N tools/fix-kinks.mjs
step jogs $N tools/mark-jogs.mjs
step direction2 $N tools/fix-direction.mjs
step ends $N tools/fix-direction-ends.mjs
step mainends $N tools/main-ends.mjs --fix
# 時間帯の規制が終日のままの区間と、歩道の印を車道の通行止めとした区間を直す（DEC-077）
step timerules $N tools/fix-time-rules.mjs
# 対象の車種が分からない時間帯の規制を、住宅地の道では避ける（DEC-079）
step vehrules $N tools/fix-vehicle-rules.mjs
step falseone $N tools/fix-false-oneway.mjs
step breaks $N tools/fix-breaks.mjs
# 高速の出入口は一般道の向きを見てつなぐ相手を選ぶので、向きが決まってから作り直す（DEC-075）
step exp3 $N tools/gen-expressway.mjs
step newjoins2 $N tools/fix-new-joins.mjs
step plainends $N tools/fix-plain-ends.mjs
step kinks2 $N tools/fix-kinks.mjs
step jogs2 $N tools/mark-jogs.mjs
step drops $N tools/fix-drops.mjs
step tolls $N tools/fix-tolls.mjs
step traffic $N tools/gen-traffic.mjs "$CENSUS"
[ -e "$D-closures.json" ] || echo '{"checkedOn":"2026-12-31","items":[]}' > "$D-closures.json"
touch "$T/step-all"; echo "[$(date +%T)] $REGION: できました $(du -sh "$D" | cut -f1)"
