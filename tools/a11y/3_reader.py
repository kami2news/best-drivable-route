from common import *
async def main():
  async with async_playwright() as p:
    b=await launch(p); c=await ctx(b); g=await c.new_page(); g.on('pageerror',lambda e:print('JSエラー',str(e)[:200]))
    await g.add_init_script("window.__s=[];document.addEventListener('DOMContentLoaded',()=>new MutationObserver(()=>{const t=document.getElementById('sr').textContent;if(t)__s.push(t)}).observe(document.getElementById('sr'),{childList:true,subtree:true,characterData:true}));window.__v=[];speechSynthesis.speak=u=>__v.push(u.text)")
    said=0
    async for s in states(g):
        x=await g.locator('body').aria_snapshot(); L=x.split('\n')
        print(f'\n===== {s}（{len(L)} 行）'); print('\n'.join(l[:150] for l in L if 'maplibre' not in l)[:3600 if s in('最初','案内中','案内の一覧','経路の候補') else 700])
        a=await g.evaluate('()=>__s'); print('>> 通知:',a[said:]); said=len(a)
    print('声',await g.evaluate('()=>__v'))
    await b.close()
asyncio.run(main())
