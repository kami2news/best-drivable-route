from common import *
RUN="""async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice']},resultTypes:['violations','incomplete']});
const f=x=>x.map(v=>({id:v.id,i:v.impact,n:v.nodes.map(n=>[n.target.join(' ').slice(0,90),(n.any[0]||n.all[0]||n.none[0]||{}).message?.slice(0,170)])}));return{v:f(r.violations),q:f(r.incomplete)}}"""
async def main():
  async with async_playwright() as p:
    b=await launch(p); seen={}; seenq={}; cnt={}
    async def chk(g,name):
        await g.evaluate(AXE); r=await g.evaluate(RUN); cnt[name]=sum(len(v['n']) for v in r['v'])
        for v in r['v']:
            for n in v['n']: seen.setdefault((v['id'],v['i'],n[0],n[1]),[]).append(name)
        for v in r['q']:
            for n in v['n']: seenq.setdefault((v['id'],n[0],n[1]),[]).append(name)
    async def nav(d,w):
        c=await ctx(b,w); g=await c.new_page()
        async for s in states(g):
            if s=='設定を開く' : await dark(g,d)
            await chk(g,f"{'夜' if d else '昼'}{w} {s}")
        await c.close()
    async def mp(m,t,w):
        c=await ctx(b,w,saved=False); g=await c.new_page(); await g.goto(f'{MAP}#spot=tsurugamine&mode={m}&time={t}'); await g.wait_for_timeout(8000); await chk(g,f'見本 {m} {t} {w}'); await c.close()
    await nav(False,390); await nav(True,390); await nav(False,1280)
    for m in('plan','drive'):
      for t in('day','night'): await mp(m,t,390)
    print('件数',cnt); print('== 違反')
    for k,s in seen.items(): print(*k,'|',len(s),s[:4])
    print('== 要確認')
    for k,s in seenq.items(): print(*k,'|',len(s),s[:2])
    await b.close()
asyncio.run(main())
