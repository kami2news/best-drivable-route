// 足した幹線の途中に残った抜けを埋める（DEC-085）。REGION=<id> node --max-old-space-size=6000 tools/fill-mids.mjs [--dry]
//   同じ OpenStreetMap の線の前後を足してあるのに、間の 60 m 以上が足されておらず、そこに（18 m 以内で同じ向きの）国道・県道の線が 90 m 以上ない所。
//   すぐ横の住宅地の道や側道を「もうある道」と見て、間だけ残していた。newroads.json を書き換える。fix-noaccess.mjs の前に流す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { DIR, F, ID as G } from './region.mjs';


const O=JSON.parse(fs.readFileSync(`${DIR}/index.json`)).origin,kx=111320*Math.cos(O[1]*Math.PI/180),o=JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))),[L0,A0]=o.meta.base,K=o.meta.scale,doc=JSON.parse(fs.readFileSync(F('newroads.json'))),nr=doc.ways;
const Q=[];
for(const[i,S]of nr){const w=o.ways[i];if(!/^(trunk|primary|secondary)$/.test(w[0])||S.length<2)continue;let x=0,y=0,p=[];
for(let k=0;k<w[9].length;k+=2){x+=w[9][k];y+=w[9][k+1];p.push([(L0+x/K-O[0])*kx,(A0+y/K-O[1])*111320]);}const s=[...S].sort((a,b)=>a[0]-b[0]);
for(let j=1;j<s.length;j++){const a=s[j-1][1],b=s[j][0];if(b<=a)continue;
const g=p.slice(Math.floor(a),Math.ceil(b)+1);let m=0;
for(let k=1;k<g.length;k++)m+=Math.hypot(g[k][0]-g[k-1][0],g[k][1]-g[k-1][1]);if(m>60)Q.push({i,w,g,m,a,b,hit:0,n:0,pts:[]});}}
for(const q of Q)for(let k=1;k<q.g.length;k++){const u=q.g[k-1],v=q.g[k],m=Math.hypot(v[0]-u[0],v[1]-u[1]);if(m<1)continue;
const c=[(v[0]-u[0])/m,(v[1]-u[1])/m];
for(let d=5;d<m;d+=15)q.pts.push({q:[u[0]+c[0]*d,u[1]+c[1]*d],c,ok:0});}
const cell=new Map();
for(const q of Q)for(const p of q.pts){const k=`${Math.floor(p.q[0]/50)},${Math.floor(p.q[1]/50)}`;(cell.get(k)??cell.set(k,[]).get(k)).push([p,q]);}
for(const f of fs.readdirSync(`${DIR}/c`)){const c=readChunk(`${DIR}/c/${f}`),N=new Map(c.nodes.map(n=>[n.id,n]));
for(const l of c.links){if(!/^(national|prefectural|major_local)$/.test(l.roadClass)||l.noMotor)continue;
const a=N.get(l.from),b=N.get(l.to);if(!a||!b)continue;
const P=[[a.x,a.y],...(l.shape??[]),[b.x,b.y]];
for(let i=1;i<P.length;i++){const u=P[i-1],v=P[i],m=Math.hypot(v[0]-u[0],v[1]-u[1]);if(m<.5)continue;
const e=[(v[0]-u[0])/m,(v[1]-u[1])/m],seen=new Set();
for(let d=0;;d+=40){const t=Math.min(d,m),cx=Math.floor((u[0]+e[0]*t)/50),cy=Math.floor((u[1]+e[1]*t)/50);
for(let g=-1;g<2;g++)for(let h=-1;h<2;h++)for(const r of cell.get(`${cx+g},${cy+h}`)??[]){if(seen.has(r))continue;seen.add(r);
const p=r[0],dot=p.c[0]*e[0]+p.c[1]*e[1];if(Math.abs(dot)<.85||(l.oneway&&r[1].w[5]&&dot*r[1].w[5]<0))continue;
const z=Math.max(0,Math.min(m,(p.q[0]-u[0])*e[0]+(p.q[1]-u[1])*e[1]));if(Math.hypot(u[0]+e[0]*z-p.q[0],u[1]+e[1]*z-p.q[1])<18)p.ok=1;}if(d>=m)break;}}}}
let n=0;
for(const q of Q){const bad=q.pts.filter(p=>!p.ok);if(bad.length*15>=90){n++;
const e=nr.find((x)=>x[0]===q.i),L=e[1].filter(([s,t])=>t<=q.a||s>=q.b),A=L.find((x)=>x[1]===q.a),B=L.find((x)=>x[0]===q.b);e[1]=L.filter((x)=>x!==A&&x!==B).concat([[A?A[0]:q.a,B?B[1]:q.b]]).sort((x,y)=>x[0]-y[0]);
const p=bad[bad.length>>1].q;console.log(G,q.i,q.w[0],q.w[1],q.w[2],'一方',q.w[5],'間',Math.round(q.m),'m 幹線なし',bad.length*15,[q.a,q.b].join('-'),(O[1]+p[1]/111320).toFixed(5)+','+(O[0]+p[0]/kx).toFixed(5));}}
if(!process.argv.includes('--dry')&&n)fs.writeFileSync(F('newroads.json'),JSON.stringify(doc));
console.log(`${G}: 途中の抜けを埋めた所 ${n}`);
