# アクセシビリティの検査（DEC-045）の共通部分。使い方: README.md
import asyncio,json,os,sys
from playwright.async_api import async_playwright
BASE=os.environ.get('NAVI_URL','http://localhost:8123/app/live.html'); MAP=os.environ.get('MAP_URL','http://localhost:8770/index.html')
OUT=os.environ.get('A11Y_OUT','/tmp/a11y'); os.makedirs(OUT,exist_ok=True)
F={'lon':139.5487,'lat':35.4746,'label':'鶴ヶ峰駅'};T={'lon':139.5265,'lat':35.4950,'label':'ズーラシア'}
ARGS=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
AXE=open(os.environ.get('AXE_JS','node_modules/axe-core/axe.min.js')).read() if os.path.exists(os.environ.get('AXE_JS','node_modules/axe-core/axe.min.js')) else ''
async def ctx(b,w=390,h=800,saved=True,**k):
    c=await b.new_context(viewport=dict(width=w,height=h),device_scale_factor=k.pop('dsf',1),locale='ja-JP',permissions=['geolocation'],geolocation=dict(longitude=F['lon'],latitude=F['lat']),**k)
    if saved: await c.add_init_script("if(!localStorage.getItem('navi-live.from')){localStorage.setItem('navi-live.from',%s);localStorage.setItem('navi-live.to',%s)}"%tuple(json.dumps(json.dumps(x)) for x in(F,T)))
    return c
async def click(g,sel): await g.evaluate("s=>{const e=document.querySelector(s);if(!e)throw new Error('なし '+s);e.click()}",sel)
async def dark(g,on):
    if (await g.evaluate("()=>document.documentElement.dataset.theme==='dark'"))!=on: await click(g,'[data-action=theme]'); await g.wait_for_timeout(2500)
async def states(g,url=BASE):
    """名前を順に返す。返した時点で、その画面になっている"""
    await g.goto(url); await g.wait_for_selector('[data-action=find]',timeout=60000); await g.wait_for_timeout(1500); yield '最初'
    await click(g,'[data-action=opts]'); await g.wait_for_timeout(200)
    if await g.get_attribute('[data-action=veh]','aria-expanded')!='true': await click(g,'[data-action=veh]')
    await g.wait_for_timeout(300); yield '設定を開く'
    await click(g,'#b-to'); await g.wait_for_selector('#q-to'); await g.fill('#q-to','海老名SA'); await g.press('#q-to','Enter'); await g.wait_for_selector('[data-hit]',timeout=40000); await g.wait_for_timeout(2500); yield '検索結果'
    await g.fill('#q-to','ぬぬぬぬぬ'); await g.press('#q-to','Enter'); await g.wait_for_timeout(5000); yield '見つからない'
    await click(g,'[data-action=edit][data-k=""]'); await g.wait_for_timeout(300)
    await click(g,'[data-action=find]'); await g.wait_for_timeout(120); yield '計算中'
    await g.wait_for_selector('[data-action=start]',timeout=120000); await g.wait_for_timeout(3000); yield '経路の候補'
    await click(g,'[data-action=start]'); await g.wait_for_timeout(5000); yield '案内中'
    await click(g,'[data-action=list]'); await g.wait_for_timeout(800); yield '案内の一覧'
    await click(g,'#panel [data-action=list]'); await g.wait_for_timeout(300)
async def launch(p): return await p.chromium.launch(executable_path='/usr/bin/google-chrome',args=ARGS)
