// 実際の所要時間（信号待ちを含む）が説明文に書かれた動画と、見積もりを比べる（DEC-037）。一覧は data/eval/real-times.json
// 使い方: node --max-old-space-size=9000 tools/real-times.mjs [名前の一部] [--out x.json]
// 動画の長さとの差から「切られた信号待ち（秒/信号）」も出す。中央値 7 秒を data/eval/criteria.json の waitPerSignalS に使っている
import fs from 'node:fs';
import { loadRegionChunks, nearestNode } from '../app/loader.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS } from '../engine/index.js';
import { prepare, search, summarize } from '../engine/router.js';
import { applyTraffic } from '../prep/traffic.js';

const root = new URL('../', import.meta.url).href;
const fetchFn=async(u)=>{try{return new Response(fs.readFileSync(new URL(u)))}catch{return new Response('',{status:404})}};
const oi=process.argv.indexOf('--out'),OUT=oi>0?process.argv[oi+1]:null,only=process.argv[2]?.startsWith('--')?null:process.argv[2];const out=[];
for(const [name,id,km,real,vid,when,kind,re,pts] of JSON.parse(fs.readFileSync('data/eval/real-times.json')).trips){if(!pts||(only&&!name.includes(only)))continue;const R=new RegExp(re.slice(1,-1));const P=pts.map(([lon,lat])=>({lon,lat}));
const net=await loadRegionChunks(P,{fetchFn,base:root,maxDetailChunks:0});const g=new RoadGraph(net.area),ctx=prepare(g,DEFAULT_VEHICLE,{...DEFAULT_OPTIONS,useExpressway:false,tollPolicy:'never'},PARAMS);
const on=new Set(net.area.links.filter(l=>R.test(`${l.name} ${l.ref??''}`)&&!/expressway|motorway/.test(l.roadClass)).flatMap(l=>[l.from,l.to]));const area={...net.area,nodes:net.area.nodes.filter(n=>on.has(n.id))};const ids=P.map(p=>nearestNode(area,net.origin,p));
let arcs=[],bad=[];const legs=[];for(let i=1;i<ids.length;i++){const a=search(ctx,ids[i-1].node.id,ids[i].node.id,{lambdaLoad:0,lambdaYen:0});if(!a){bad.push(i);continue}legs.push(summarize(ctx,a));arcs=arcs.concat(a)}
const m=legs.reduce((s,l)=>s+l.distanceM,0)/1000,free=legs.reduce((s,l)=>s+l.timeS,0)/60,own=arcs.filter(x=>R.test(`${x.link.name} ${x.link.ref??''}`)).reduce((s,x)=>s+x.link.lengthM,0)/1000/m,sig=arcs.reduce((s,x)=>s+(g.node(x.to).signal?g.node(x.to).signalShare??1:0),0);const t={};for(const p of ['day','peak']){applyTraffic(net.area,net.origin,net.traffic,p);t[p]=free+arcs.reduce((s,x)=>s+(x.link.trafficS??0),0)/60}
out.push({name,id,kind,when,km,real,vid,m:+m.toFixed(1),free:+free.toFixed(1),day:+t.day.toFixed(1),peak:+t.peak.toFixed(1),sig:Math.round(sig),own:+own.toFixed(2)});
console.log(`${name} 距離 ${m.toFixed(1)}/${km??'—'} km 道 ${Math.round(own*100)}% 信号 ${Math.round(sig)} 実走 ${real} 分｜空 ${(free/real).toFixed(2)} 昼 ${(t.day/real).toFixed(2)} 朝夕 ${(t.peak/real).toFixed(2)}｜動画 ${vid} 切った待ち ${((real-vid)*60/sig).toFixed(1)} 秒/信号 ${bad.length?'つながらない '+bad:''} 付け ${ids.map(d=>Math.round(d.distanceM??d.dist??0)).join()}`)}
if(OUT)fs.writeFileSync(OUT,JSON.stringify(out));
