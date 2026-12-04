import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../tests/_loader.mjs';

const { cropForest } = await import('../../assets/scripts/core/TerrainData.ts');
const { values } = parseArgs({ options: {
  raw: { type: 'string' }, output: { type: 'string' }, overrides: { type: 'string' },
} });
if (values.overrides) {
  const { TERRAIN } = await import('../../assets/scripts/core/Constants.ts');
  const patch = JSON.parse(fs.readFileSync(values.overrides, 'utf8'));
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(TERRAIN, key) || typeof TERRAIN[key] !== 'number' || !Number.isFinite(value))
      throw new Error('未知或无效的地形参数 ' + key);
    TERRAIN[key] = value;
  }
}
const mapDir = new URL('../../assets/resources/maps/', import.meta.url);
const raw = JSON.parse(fs.readFileSync(values.raw ?? new URL('out/forest_1234_raw.json', import.meta.url)));
const rules = JSON.parse(fs.readFileSync(new URL('prop-heights.json', import.meta.url)));
if (raw.seed !== 1234 || raw.biome !== 'forest' || Object.keys(raw.unknownUvs).length) {
  throw new Error('Expected the seed 1234 forest export with all sprite UVs identified');
}
for (const key of ['heights', 'pathMask', 'wallNoise']) {
  const item = raw[key], bytes = Buffer.from(item.base64, 'base64');
  if (item.type !== 'Float32Array' || item.length !== (raw.res + 1) ** 2 || bytes.length !== item.length * 4) {
    throw new Error('Invalid raw terrain array: ' + key);
  }
  raw[key] = Float32Array.from({ length: item.length }, (_, i) => bytes.readFloatLE(i * 4));
}
const map = cropForest(raw, rules);
const { heights, pathMask } = map.grid;
const encoded = Buffer.alloc(heights.length * 4);
heights.forEach((v, i) => encoded.writeFloatLE(v, i * 4));
const grid = { ...map.grid, heights: encoded.toString('base64'), pathMask: Buffer.from(pathMask).toString('base64') };
const file = values.output ?? fileURLToPath(new URL('forest_1234_third.json', mapDir));
fs.mkdirSync(dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify({ ...map, grid }) + '\n');
console.log(JSON.stringify({ seed: map.seed, center: map.crop.center, shift: map.crop.shift, res: grid.res,
  ponds: map.ponds.map(p => p.coverage), props: map.props.length, colliders: map.colliders.length,
  connectivity: map.connectivity }, null, 2));
