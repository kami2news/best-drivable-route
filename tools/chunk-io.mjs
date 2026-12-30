// 道路網の区画ファイル（data/regions/shutoken/{c,m}/*.json.gz）の読み書き。書くときは小さい形式（prep/pack.js、DEC-034）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { packChunk, unpackChunk } from '../prep/pack.js';

export const readChunk = (file) => unpackChunk(JSON.parse(zlib.gunzipSync(fs.readFileSync(file))));
export const writeChunk = (file, chunk) => fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(packChunk(chunk)), { level: 9 }));
