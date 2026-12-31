from common import *
C="""()=>{const P=c=>{const m=c.match(/[\\d.]+/g).map(Number);return m.length>3?m:[...m,1]};const L=a=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(a[0])+.7152*f(a[1])+.0722*f(a[2])};
const bg=e=>{for(;e;e=e.parentElement){const c=P(getComputedStyle(e).backgroundColor);if(c[3]>.99)return c}return[255,255,255,1]};const R=(a,b)=>{a=L(a);b=L(b);return +((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)};
const o={};const add=(n,v)=>{o[n]=Math.min(o[n]??99,v)};
for(const e of document.querySelectorAll('input,select')){const s=getComputedStyle(e);const b=bg(e.parentElement);const v=[R(P(s.borderBottomColor),b),R(P(s.borderTopColor),b),e.checked?R(P(s.backgroundColor),b):0];add((e.type||e.tagName)+(e.checked?'(選択)':'')+'の枠',Math.max(...v))}
for(const e of document.querySelectorAll('.km1-icon')){if(!e.getBoundingClientRect().width)continue;const s=getComputedStyle(e.querySelector('path')||e);add('記号 '+(e.querySelector('use')?.getAttribute('href')||''),R(P(getComputedStyle(e).color),bg(e)))}
for(const e of document.querySelectorAll('.km1-progress__bar'))add('進み具合の棒',R(P(getComputedStyle(e).backgroundColor),bg(e.parentElement.parentElement)));
for(const e of document.querySelectorAll('.km1-li--selected,.sec--current,.steps li[aria-current]')){const s=getComputedStyle(e);o['選択中の行 地の差']=R(P(s.backgroundColor),bg(e.parentElement));o['選択中の行 影と線']=s.boxShadow.slice(0,60)+'/'+s.borderLeft}
return Object.fromEntries(Object.entries(o).filter(([k,v])=>typeof v==='string'||v<3||/枠|棒|行/.test(k)))}"""
async def main():
  async with async_playwright() as p:
    b=await launch(p)
    for d in(False,True):
        c=await ctx(b); g=await c.new_page(); acc={}
        async for s in states(g):
            if s=='設定を開く': await dark(g,d)
            if s!='最初': acc.update({k:v for k,v in (await g.evaluate(C)).items() if not isinstance(v,(int,float)) or v<acc.get(k,99)})
        print('夜' if d else '昼',json.dumps(acc,ensure_ascii=False)); await c.close()
    c=await ctx(b,forced_colors='active'); g=await c.new_page(); i=0
    async for s in states(g):
        if s=='設定を開く': await g.evaluate("()=>document.querySelector('.legend').scrollIntoView()"); await g.wait_for_timeout(300)
        if s=='経路の候補': await g.evaluate("()=>document.querySelector('[data-action=select]').scrollIntoView({block:'center'})"); await g.wait_for_timeout(300)
        if s in('設定を開く','経路の候補','案内中','案内の一覧'): await g.screenshot(path=f'{OUT}/f_{i}.png'); i+=1
    await c.close()
    c=await ctx(b,reduced_motion='reduce'); g=await c.new_page()
    async for s in states(g):
        if s=='案内中': print('動きを減らす: 地図が動いているか', await g.evaluate("()=>{return [...document.getAnimations()].length}")); 
    await c.close()
    c=await ctx(b,320,568); g=await c.new_page()
    async for s in states(g):
        if s=='案内中': await g.screenshot(path=f'{OUT}/f_9.png'); print('車',await g.evaluate("()=>{const a=document.querySelector('.me-arrow').getBoundingClientRect();return [a.top,a.bottom,document.getElementById('banner').getBoundingClientRect().bottom,document.getElementById('drivebar').getBoundingClientRect().top].map(Math.round)}"))
    await b.close()
asyncio.run(main())
