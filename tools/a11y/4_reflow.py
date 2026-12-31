from common import *
# はみ出し・切れた字・重なり
CHK="""()=>{const W=innerWidth,out=[];const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>2&&r.height>2&&s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('.maplibregl-canvas-container,.live__sr,.live__skip,[hidden],svg')};
if(document.documentElement.scrollWidth>W+1)out.push('横にはみ出す '+document.documentElement.scrollWidth+'>'+W);
for(const e of document.querySelectorAll('.live *')){if(!vis(e))continue;const r=e.getBoundingClientRect(),s=getComputedStyle(e);const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
if((own||e.tagName==='BUTTON')&&(r.right>W+1||r.left<-1))out.push('画面の外 '+e.className+' '+e.textContent.trim().slice(0,20));
if(own&&e.tagName!=='OPTION'&&((e.scrollWidth>e.clientWidth+2&&s.overflowX!=='visible'&&s.display!=='inline')))out.push('字が切れる '+(e.className||e.tagName)+' '+e.textContent.trim().slice(0,24));
if(e.tagName==='SELECT'){const c=document.createElement('canvas').getContext('2d');c.font=s.font;const t=e.selectedOptions[0]?.textContent||'';if(c.measureText(t).width>e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)+2)out.push('選択肢が切れる '+t)}}
const p=document.getElementById('panel');if(p&&p.scrollWidth>p.clientWidth+1)out.push('操作の面が横に動く '+p.scrollWidth+'>'+p.clientWidth);
const bn=document.getElementById('banner'),br=document.getElementById('drivebar');if(bn&&!bn.hidden){const a=bn.getBoundingClientRect(),b=br.getBoundingClientRect();out.push(`帯の間の地図 ${Math.round(b.top-a.bottom)}/${innerHeight}`);if(a.bottom>b.top)out.push('上下の帯が重なる')}
return [...new Set(out)]}"""
SP="*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}"
async def main():
  async with async_playwright() as p:
    b=await launch(p)
    for name,w,h,css,kw in [('320幅',320,568,None,{}),('拡大400%（1280→320x256）',320,256,None,{}),('文字間隔',390,844,SP,{}),('文字200%',390,844,'TEXT200',{}),('横向き',844,390,None,{})]:
        c=await ctx(b,w,h)
        g=await c.new_page(); i=0; print('==',name)
        async for s in states(g):
            if i==0 and css and css!='TEXT200': await g.add_style_tag(content=css)
            if css=='TEXT200': await g.evaluate("()=>{for(const e of document.querySelectorAll('.live *')){if(e.dataset.x2||e.closest('svg,.maplibregl-map'))continue;const f=parseFloat(getComputedStyle(e).fontSize);e.dataset.f=f}for(const e of document.querySelectorAll('.live [data-f]')){if(e.dataset.x2)continue;e.style.setProperty('font-size',e.dataset.f*2+'px','important');e.style.setProperty('line-height','1.5','important');e.dataset.x2=1}}")
            r=await g.evaluate(CHK); i+=1
            if r: print(' ',s,r[:9])
            if s in('最初','経路の候補','案内中','案内の一覧'): await g.screenshot(path=f"{OUT}/s4_{name[:4]}_{i}.png")
        await c.close()
    await b.close()
asyncio.run(main())
