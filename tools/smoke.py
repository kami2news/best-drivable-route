# 画面の通し確認（Playwright）: 検索 → 決定 → 比較 → 条件変更 → 再計算 → 案内 → 到着
import sys, pathlib
from playwright.sync_api import sync_playwright
html = pathlib.Path(sys.argv[1]).resolve().as_uri()
out = pathlib.Path(sys.argv[2]); out.mkdir(exist_ok=True)
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    for name, vp in [('desktop', {'width': 1366, 'height': 860}), ('mobile', {'width': 390, 'height': 844})]:
        pg = b.new_page(viewport=vp)
        pg.on('console', lambda m: m.type == 'error' and 'ERR_FAILED' not in m.text and errors.append(m.text))  # フォントの読み込み遮断は除く
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        pg.goto(html)
        pg.screenshot(path=str(out / f'{name}-1-search.png'), full_page=True)
        assert pg.get_attribute('[data-action=decide]', 'aria-disabled') == 'true'
        pg.click('[data-action=decide]', force=True)  # 無効のときは何も起きない
        assert pg.inner_text('.screen-title') == '目的地を探す'
        pg.fill('#q', 'モール')
        pg.click('[data-action=pick]')
        # 経由地を 2 か所足して入れ替え、1 か所外す
        pg.click('[data-action=via-add]'); pg.select_option('#via-0', 'm1')
        pg.click('[data-action=via-add]'); pg.select_option('#via-1', 'r2')
        pg.click('[data-action=via-up][data-index="1"]')
        assert pg.input_value('#via-0') == 'r2' and pg.input_value('#via-1') == 'm1'
        pg.screenshot(path=str(out / f'{name}-1b-vias.png'), full_page=True)
        pg.click('[data-action=via-remove][data-index="0"]')
        pg.click('[data-action=via-remove][data-index="0"]')
        pg.click('[data-action=decide]')
        assert pg.inner_text('.screen-title') == 'ルートの条件と候補', '目的地決定後は必ず比較画面'
        assert pg.get_attribute('[data-action=start]', 'aria-disabled') is None
        pg.screenshot(path=str(out / f'{name}-2-compare.png'), full_page=True)
        # 条件を変えると案内開始できない
        pg.click('label[for=o-hasEtc]')
        assert pg.get_attribute('[data-action=start]', 'aria-disabled') == 'true'
        pg.screenshot(path=str(out / f'{name}-3-stale.png'), full_page=True)
        pg.click('[data-action=start]', force=True)
        assert pg.inner_text('.screen-title') == 'ルートの条件と候補'
        pg.click('[data-action=recalc]')
        assert pg.get_attribute('[data-action=start]', 'aria-disabled') is None
        # 車両の編集: 誤った値
        pg.click('[data-action=edit-vehicle]')
        # 車種から選ぶ → 寸法が入り、保存で車種名になる
        pg.select_option('#v-spec', 'toyota-alphard')
        assert pg.input_value('#v-widthM') == '1.85'
        pg.screenshot(path=str(out / f'{name}-4a-vehicle-spec.png'), full_page=True)
        pg.click('[data-action=save-vehicle]')
        assert 'アルファード' in pg.inner_text('#h-veh + .f2-badge')
        pg.click('[data-action=recalc]')
        pg.click('[data-action=edit-vehicle]')
        assert pg.input_value('#v-spec') == 'toyota-alphard'
        pg.fill('#v-widthM', '16.95')
        pg.click('[data-action=save-vehicle]')
        pg.screenshot(path=str(out / f'{name}-4-vehicle-error.png'), full_page=True)
        assert 'f2-errsum' in pg.content()
        pg.fill('#v-widthM', '1.80'); pg.fill('#v-heightM', '2.2')
        pg.click('[data-action=save-vehicle]')
        assert pg.get_attribute('[data-action=start]', 'aria-disabled') == 'true'
        pg.click('[data-action=recalc]')
        pg.screenshot(path=str(out / f'{name}-5-recalc-bigcar.png'), full_page=True)
        pg.click('label.cand:nth-of-type(2)')
        pg.click('[data-action=start]')
        assert pg.inner_text('.screen-title') == '案内中'
        pg.click('[data-action=next]')
        pg.screenshot(path=str(out / f'{name}-6-guide.png'), full_page=True)
        for _ in range(20):
            if pg.inner_text('.screen-title') != '案内中': break
            pg.click('[data-action=next]')
        assert 'に到着しました' in pg.inner_text('.screen-title')
        # 道路の報告: 道を選ばずに保存 → エラー、選んで保存 → 件数が出る
        pg.click('input[name=rkind][value=impassable]')
        pg.click('[data-action=send-report]')
        assert 'f2-errsum' in pg.content()
        pg.select_option('#r-link', index=1)
        pg.fill('#r-comment', '試験の報告です')
        pg.click('[data-action=send-report]')
        assert '保存した報告 1 件' in pg.content()
        pg.screenshot(path=str(out / f'{name}-7-arrive.png'), full_page=True)
        # ダーク
        pg.click('[data-action=new]')
        pg.evaluate("document.documentElement.dataset.theme='dark'")
        pg.fill('#q', 'モール'); pg.click('[data-action=pick]'); pg.click('[data-action=decide]')
        pg.screenshot(path=str(out / f'{name}-8-dark.png'), full_page=True)
        # 実データのエリア: 地図を押して出発地・目的地を選ぶ
        pg.click('[data-action=back]')
        pg.select_option('#area', 'tsurugamine')
        assert pg.inner_text('.screen-title') == '出発地と目的地を選ぶ'
        pg.fill('#q', 'ローソン')
        assert 'ローソン' in pg.inner_text('.results')
        box = pg.locator('svg.mapsvg').bounding_box()
        pg.mouse.click(box['x'] + box['width'] * 0.45, box['y'] + box['height'] * 0.6)
        pg.mouse.click(box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.3)
        assert pg.get_attribute('[data-action=decide]', 'aria-disabled') is None
        pg.click('[data-action=decide]')
        assert pg.inner_text('.screen-title') == 'ルートの条件と候補'
        assert pg.locator('.cand').count() >= 1
        pg.screenshot(path=str(out / f'{name}-9-real.png'), full_page=True)
        pg.click('[data-action=start]')
        for _ in range(3): pg.click('[data-action=next]')
        pg.screenshot(path=str(out / f'{name}-10-real-guide.png'), full_page=True)
        pg.evaluate("localStorage.clear()")
        pg.close()
    b.close()
print('errors:', errors)
print('OK' if not errors else 'NG')
