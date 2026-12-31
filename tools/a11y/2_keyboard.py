from common import *
AE="""()=>{const e=document.activeElement;if(!e||e===document.body)return '（なし）';const r=e.getBoundingClientRect(),s=getComputedStyle(e);const cx=r.x+r.width/2,cy=r.y+r.height/2;const top=document.elementFromPoint(Math.min(innerWidth-1,Math.max(0,cx)),Math.min(innerHeight-1,Math.max(0,cy)));
return [e.tagName.toLowerCase(),(e.getAttribute('aria-label')||e.labels?.[0]?.textContent||e.textContent||e.title||'').trim().replace(/\\s+/g,' ').slice(0,26),e.dataset.action||e.id||'',(s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0)||s.boxShadow!=='none'?'枠あり':'枠なし',(top&&(e.contains(top)||top.contains(e)))?'':'隠れている'].filter(Boolean).join('|')}"""
async def walk(g,n=60):
    seq=[]
    for _ in range(n):
        await g.keyboard.press('Tab'); a=await g.evaluate(AE)
        if seq and a==seq[0]: break
        seq.append(a)
        if a=='（なし）' and len(seq)>3: break
    return seq
async def foc(g,sel): await g.focus(sel)
async def main():
  async with async_playwright() as p:
    b=await launch(p); c=await ctx(b); g=await c.new_page(); g.on('pageerror',lambda e:print('JSエラー',str(e)[:200]))
    await g.goto(BASE); await g.wait_for_selector('[data-action=find]'); await g.wait_for_timeout(2000)
    print('最初の順番'); print('\n'.join('  '+x for x in await walk(g)))
    async def act(sel,key='Enter',wait=500,label=''):
        await foc(g,sel); await g.keyboard.press(key); await g.wait_for_timeout(wait); print(f'{label or sel} → ',await g.evaluate(AE))
    await act('[data-action=veh]',label='車両を開く'); await act('[data-action=opts]',label='地図の設定を開く'); await act('[data-action=theme]',wait=2500,label='夜の地図'); await act('[data-action=theme]',wait=2500,label='昼の地図')
    await act('[data-action=usetime]','Space',label='時間帯規制のチェック'); await act('[data-action=swap]',wait=1500,label='逆に回る'); await act('[data-action=swap]',wait=1500,label='逆に回る')
    await act('#b-to',label='目的地を変える'); await g.keyboard.type('ズーラシア'); await g.keyboard.press('Enter'); await g.wait_for_timeout(4000); print('検索した後',await g.evaluate(AE))
    await g.focus('[data-hit]'); await g.keyboard.press('Enter'); await g.wait_for_timeout(1500); print('候補を選んだ後',await g.evaluate(AE))
    if await g.query_selector('[data-action=find]'): await act('[data-action=find]',wait=200,label='経路を出す')
    await g.wait_for_selector('[data-action=start]',timeout=120000); await g.wait_for_timeout(2500); print('経路が出た後',await g.evaluate(AE))
    print('候補の画面の順番'); print('\n'.join('  '+x for x in await walk(g,70)))
    ids=await g.evaluate("()=>[...document.querySelectorAll('[data-action=select]')].map(e=>e.dataset.id)")
    await act(f'[data-action=select][data-id="{ids[-1]}"]',wait=800,label='別の候補')
    await act('[data-action=start]',wait=4000,label='案内を開始')
    print('案内中の順番'); print('\n'.join('  '+x for x in await walk(g)))
    await foc(g,'[data-action=voice]'); await c.set_geolocation(dict(longitude=F['lon']+.0001,latitude=F['lat'])); await g.wait_for_timeout(2500); print('案内中に位置が変わった後',await g.evaluate(AE))
    await act('[data-action=voice]',label='音声'); await act('[data-action=overview]',wait=1500,label='全体'); await act('[data-action=follow]',wait=1500,label='現在地'); await act('#drivebar [data-action=list]',wait=1000,label='一覧')
    print('一覧の順番'); print('\n'.join('  '+x for x in (await walk(g))[:40]))
    await g.keyboard.press('Escape'); await g.wait_for_timeout(500); print('Esc で閉じるか', await g.evaluate("()=>!document.querySelector('.live').classList.contains('live--list')"),await g.evaluate(AE))
    if await g.evaluate("()=>document.querySelector('.live').classList.contains('live--list')"): await act('#panel [data-action=list]',wait=800,label='一覧を閉じる')
    await act('[data-action=end]',wait=1500,label='案内を終了')
    await b.close()
asyncio.run(main())
