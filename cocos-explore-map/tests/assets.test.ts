// Imported-asset sanity checks (M01). Reads files only; no engine code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const p = (...parts: string[]) => path.join(root, ...parts);

function pngSize(file: string): [number, number] {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 1, 4), 'PNG', `${file} 不是 PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

const ATTRIBUTES = new Set(['钢', '土', '雷', '水', '一般']);

test('companion catalog has 96 entries with 5 attributes', () => {
  const catalog = JSON.parse(fs.readFileSync(p('assets/bundles/companions/catalog.json'), 'utf8'));
  assert.equal(catalog.companions.length, 96);
  for (const c of catalog.companions) {
    assert.ok(ATTRIBUTES.has(c.attribute), `${c.no} 属性 ${c.attribute}`);
    assert.ok(c.name && c.skillName, `${c.no} 缺少名称或技能名`);
    assert.deepEqual(c.directionOrder, ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW']);
  }
});

test('every companion has a 1024x512 atlas and animations.json', () => {
  const catalog = JSON.parse(fs.readFileSync(p('assets/bundles/companions/catalog.json'), 'utf8'));
  for (const c of catalog.companions) {
    const dir = p('assets/bundles/companions', String(c.no).padStart(3, '0'));
    assert.deepEqual(pngSize(path.join(dir, 'all_128.png')), [1024, 512], `${c.no} 图集尺寸`);
    const anim = JSON.parse(fs.readFileSync(path.join(dir, 'animations.json'), 'utf8'));
    assert.ok(anim.directions, `${c.no} animations.json 缺少 directions`);
  }
});

test('trainers: 2 skins x 4 atlases (1536x1024) + manifest', () => {
  for (const skin of ['classic', 'knight']) {
    const manifest = JSON.parse(fs.readFileSync(p('assets/bundles/trainers', skin, 'manifest.json'), 'utf8'));
    assert.equal(manifest.characters.length, 4);
    assert.equal(manifest.unitsPerPixel, 0.03);
    for (const ch of manifest.characters) {
      assert.deepEqual(pngSize(p('assets/bundles/trainers', skin, ch.atlas)), [1536, 1024], `${skin}/${ch.atlas}`);
    }
  }
});

test('each trainer manifest resolves to four distinct PNG portraits', () => {
  for (const skin of ['classic', 'knight']) {
    const manifest = JSON.parse(fs.readFileSync(p('assets/bundles/trainers', skin, 'manifest.json'), 'utf8'));
    assert.equal(new Set(manifest.characters.map((ch: {portrait: string}) => ch.portrait)).size, 4);
    for (const ch of manifest.characters) {
      const [width, height] = pngSize(p('assets/bundles/trainers', skin, ch.portrait));
      assert.ok(width > 0 && height > 0, `${skin}/${ch.portrait}`);
    }
  }
});

test('forest textures and music present', () => {
  for (const f of ['ground.png', 'cliff.png', 'path.png', 'atlas.png', 'atlas.json']) {
    assert.ok(fs.existsSync(p('assets/resources/textures/forest', f)), f);
  }
  const music = fs.readdirSync(p('assets/resources/audio/music')).filter((f) => f.endsWith('.ogg')).sort();
  assert.deepEqual(music, ['boss.ogg', 'ingame1.ogg', 'ingame2.ogg', 'ingame3.ogg', 'ingame4.ogg', 'menu.ogg']);
});

test('the five companion attributes have usable icons and VFX shapes', () => {
  const { attributes } = JSON.parse(fs.readFileSync(p('assets/resources/config/attributes.json'), 'utf8'));
  assert.deepEqual(new Set(attributes.map((a: {name: string}) => a.name)), ATTRIBUTES);
  for (const a of attributes) {
    assert.equal(a.icon, `ui/types/${a.key}.png`);
    assert.ok(pngSize(p('assets/resources', a.icon))[0] > 0);
    assert.match(a.color, /^#[0-9A-F]{6}$/);
    assert.ok(['Rock', 'Bolt', 'Drop', 'Star'].includes(a.vfxShape));
  }
});

test('the shared atlas excludes restricted sprites and the altar embeds four replacement textures', () => {
  const read = (file: string) => fs.readFileSync(p('assets/resources', file));
  const atlas = JSON.parse(read('textures/common/atlas.json').toString());
  assert.deepEqual(Object.keys(atlas.sprites).sort(), ['altar', 'berry', 'boss', 'cage', 'greed', 'rock']);
  const model = read('models/altar.glb');
  const jsonLength = model.readUInt32LE(12);
  const gltf = JSON.parse(model.toString('utf8', 20, 20 + jsonLength));
  assert.equal(model.readUInt32LE(8), model.length);
  assert.doesNotMatch(model.toString('utf8', 20, 20 + jsonLength), /unown/i);
  const textures = new Set<string>();
  for (const mat of gltf.materials.filter((m: {name: string}) => m.name.startsWith('forest_rune_'))) {
    const index = mat.pbrMetallicRoughness.baseColorTexture.index;
    const image = gltf.images[gltf.textures[index].source];
    const view = gltf.bufferViews[image.bufferView];
    const start = 28 + jsonLength + view.byteOffset;
    assert.equal(image.name, mat.name);
    assert.equal(model.toString('ascii', start + 1, start + 4), 'PNG');
    textures.add(model.subarray(start, start + view.byteLength).toString('base64'));
  }
  assert.equal(textures.size, 4);
});
