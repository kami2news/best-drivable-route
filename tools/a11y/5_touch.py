from common import *
T="""()=>{const o=[];const q=[...document.querySelectorAll('button,select,input,summary,a[href]')].filter(e=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2&&!e.closest('[inert],[hidden]')&&getComputedStyle(e).visibility!=='hidden'});
for(const e of q){let r=e.getBoundingClientRect();if(e.closest('label')&&/checkbox|radio/.test(e.type))r=e.closest('label').getBoundingClientRect();if(r.height<43.5||r.width<43.5)o.push(`${e.className||e.tagName}「${(e.getAttribute('aria-label')||e.textContent).trim().slice(0,12)}」${Math.round(r.width)}x${Math.round(r.height)}`)}return [...new Set(o)]}"""
async def main():
  async with async_playwright() as p:
    b=await launch(p)
    for w,h in((390,844),(844,390)):
        c=await ctx(b,w,h,has_touch=True,is_mobile=True); g=await c.new_page(); g.on('pageerror',lambda e:print('JSエラー',str(e)[:200]))
        async for s in states(g):
            if s in('設定を開く','検索結果','経路の候補','案内中','案内の一覧'): print(w,s,await g.evaluate(T))
            if s=='設定を開く' : await g.evaluate("()=>document.querySelector('.legend').scrollIntoView({block:'end'})"); await g.screenshot(path=f'{OUT}/t_{w}.png')
        await c.close()
    # エラー文
    for nm,setup in [('位置の許可なし',{'permissions':[]}),]:
        c=await b.new_context(viewport=dict(width=390,height=844),locale='ja-JP'); g=await c.new_page(); await g.goto(BASE); await g.wait_for_selector('#q-to'); await g.wait_for_timeout(1500)
        await g.evaluate("()=>{window.__s=[];new MutationObserver(()=>{const t=document.getElementById('sr').textContent;if(t)__s.push(t)}).observe(document.getElementById('sr'),{childList:true})}")
        await g.focus('#q-to'); await g.fill('#q-to','ズーラシア'); await g.wait_for_selector('[data-hit]',timeout=40000); await g.wait_for_timeout(1500); await g.focus('[data-hit]'); await g.keyboard.press('Enter'); await g.wait_for_timeout(2500)
        print(nm,await g.evaluate("()=>[document.querySelector('.km1-alert')?.textContent,document.activeElement.id||document.activeElement.tagName,__s]"))
        # キーボードで地図の真ん中を選ぶ
        await g.focus('.maplibregl-canvas'); await g.keyboard.press('ArrowRight'); await g.wait_for_timeout(700); await g.screenshot(path=f'{OUT}/t_map.png'); await g.keyboard.press('Enter'); await g.wait_for_timeout(3000)
        print('Enter の後',await g.evaluate("()=>[document.querySelector('.map-pop')?.textContent.trim().slice(0,60),document.activeElement.textContent.slice(0,20)]")); await g.keyboard.press('Escape'); await g.wait_for_timeout(300); print('Esc の後',await g.evaluate("()=>[!!document.querySelector('.map-pop'),document.activeElement.className]"))
        await c.close()
    # 通行止めの標識（昼夜）
    for d in(False,True):
        c=await ctx(b,600,600); g=await c.new_page(); 
        async for s in states(g):
            if s=='経路の候補': await dark(g,d); await g.evaluate("()=>{document.querySelector('.maplibregl-ctrl-zoom-in').click()}"); await g.wait_for_timeout(900); await g.evaluate("()=>{document.querySelector('.maplibregl-ctrl-zoom-in').click()}"); await g.wait_for_timeout(5000); await g.screenshot(path=f'{OUT}/t_c{int(d)}.png'); break
        await c.close()
    await b.close()
asyncio.run(main())
