import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveSkill, type VfxMapData } from '../assets/scripts/core/VfxMap';

const catalogPath = new URL('../assets/bundles/companions/catalog.json', import.meta.url);
const mapPath = new URL('../assets/bundles/companions/vfx-map.json', import.meta.url);
const generator = new URL('../tools/asset-import/build_vfx_map.mjs', import.meta.url).pathname;
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
function map(): VfxMapData {
  return JSON.parse(readFileSync(mapPath, 'utf8'));
}

test('every catalog companion retains its skill and gains an element-appropriate mapped recipe', () => {
  const data = map();
  assert.equal(Object.keys(data.companions).length, 96);
  const arch = new Set(),
    variants = new Set();
  for (const c of catalog.companions) {
    const skill = resolveSkill(data, c.no);
    assert.equal(skill.skillName, c.skillName);
    assert.equal(skill.element, c.attribute);
    arch.add(skill.archetype);
    variants.add(skill.variant);
  }
  assert.equal(arch.size, 11);
  assert.ok(variants.size >= 20);
  assert.equal(resolveSkill(data, 129).archetype, 'strike');
  assert.equal(resolveSkill(data, 130).archetype, 'spin');
  assert.equal(resolveSkill(data, 141).variant, 'falling-stone');
  assert.equal(resolveSkill(data, 158).variant, 'fault-rings');
  assert.equal(resolveSkill(data, 171).archetype, 'beam');
  assert.equal(resolveSkill(data, 182).archetype, 'chain');
  assert.equal(resolveSkill(data, 187).variant, 'water-beads');
  assert.equal(resolveSkill(data, 194).variant, 'skip-stone');
  assert.equal(resolveSkill(data, 204).archetype, 'beam');
  assert.equal(resolveSkill(data, 225).archetype, 'vortex');
  assert.equal(resolveSkill(data, 249).archetype, 'dash');
});

test('valid live overrides retain identity, diagnose invalid elements, variants, names and numbers', () => {
  const data = map();
  data.overrides = { '129': { archetype: 'beam' } };
  assert.equal(resolveSkill(data, 129).variant, 'twin-ray');
  data.overrides['129'] = { archetype: 'strike', variant: 'fang-spark' };
  assert.equal(resolveSkill(data, 129).variant, 'fang-spark');
  for (const patch of [
    { archetype: 'wave' },
    { variant: 'ice-ray' },
    { skillName: 'override' },
    { archetype: 'toString' },
  ]) {
    data.overrides['129'] = patch as any;
    assert.throws(() => resolveSkill(data, 129));
  }
  assert.throws(() => resolveSkill(data, 999));
});

test('regeneration is byte-reproducible, keeps manual overrides, reacts to description changes, rejects orphan overrides atomically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forest-vfx-'));
  const output = join(dir, 'map.json'),
    inputs = join(dir, 'catalog.json');
  const run = () =>
    execFileSync(process.execPath, [decodeURIComponent(generator), '--catalog', inputs, '--output', output], {
      stdio: 'pipe',
    });
  try {
    writeFileSync(inputs, readFileSync(catalogPath));
    run();
    assert.equal(readFileSync(output, 'utf8'), readFileSync(mapPath, 'utf8'));
    const manual = JSON.parse(readFileSync(output, 'utf8'));
    manual.overrides = { '129': { archetype: 'beam', variant: 'twin-ray' } };
    writeFileSync(output, JSON.stringify(manual));
    run();
    const rebuilt = readFileSync(output, 'utf8');
    run();
    assert.equal(readFileSync(output, 'utf8'), rebuilt);
    assert.equal(resolveSkill(JSON.parse(rebuilt), 129).variant, 'twin-ray');
    const changed = JSON.parse(readFileSync(inputs, 'utf8'));
    changed.companions.find((c) => c.no === 130).skillDescription = '尖锐刃面近身交错闪动';
    writeFileSync(inputs, JSON.stringify(changed));
    run();
    assert.equal(resolveSkill(JSON.parse(readFileSync(output, 'utf8')), 130).archetype, 'strike');
    manual.overrides['999'] = { variant: 'no-such-variant' };
    const invalid = JSON.stringify(manual);
    writeFileSync(output, invalid);
    assert.throws(run);
    assert.equal(readFileSync(output, 'utf8'), invalid);
    const malformed = JSON.stringify({ ...manual, overrides: null });
    writeFileSync(output, malformed);
    assert.throws(run);
    assert.equal(readFileSync(output, 'utf8'), malformed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
