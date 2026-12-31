# アクセシビリティの検査（DEC-045）

画面を実際に動かし、最初・設定・検索・計算中・候補・案内中・一覧の 8 つの場面を順に調べる。Python の Playwright と Chrome が要る。

```sh
npm i --no-save axe-core            # 1 だけで使う
python3 -m http.server 8123 &       # リポジトリの直下で
python3 tools/a11y/1_axe.py         # 自動検査（WCAG 2.2 A・AA）。昼・夜・PC の幅
python3 tools/a11y/2_keyboard.py    # キーボードだけで出発から案内の終了まで
python3 tools/a11y/3_reader.py      # 読み上げソフトに渡る名前・役割・知らせ
python3 tools/a11y/4_reflow.py      # 320px・400%・文字間隔・文字 200%・横向き
python3 tools/a11y/4_colors.py      # 枠と記号の明暗差・色の強制・動きを減らす設定
python3 tools/a11y/5_touch.py       # 押せる大きさ・エラー文・地図のキー操作
```

1 と 5 は専用マップの見本（navi-map を 8770 番で配信）も見る。見本がなければ `MAP_URL` を変えるか、その行を外す。写真は `A11Y_OUT`（既定は /tmp/a11y）に出る。
