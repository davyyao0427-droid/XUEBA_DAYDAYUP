import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSelection, mockSelection, parseLoadout, TRAINERS } from '../assets/scripts/core/Loadout';

const roster = new Set([129, 174, 187, 249]);
const trainer = { id: 'purple', ownedSkins: ['classic', 'knight'] };
const data = { version: 1, trainer, companion: { no: 187 } };

test('equipped skin takes precedence, then owned knight, then classic, for every trainer', () => {
  for (const id of Object.keys(TRAINERS)) {
    for (const [ownedSkins, equippedSkin, skin] of [
      [[], 'knight', 'knight'], [['knight'], 'classic', 'classic'], [['knight'], undefined, 'knight'],
      [['classic'], null, 'classic'], [[], undefined, 'classic'],
    ]) {
      assert.deepEqual(parseLoadout({ ...data, trainer: { id, ownedSkins, equippedSkin } }, roster),
        { selection: { trainer: id, skin, companion: 187 } });
    }
  }
});

test('invalid payloads and numbers absent from the catalog warn and reset the entire selection', () => {
  for (const value of [null, [], '', {}, { ...data, version: 2 }, { ...data, trainer: null },
    ...[{ id: 'red' }, { id: 'constructor' }, { ownedSkins: 'knight' }, { ownedSkins: ['unknown'] },
      { equippedSkin: 'gold' }].map(patch => ({ ...data, trainer: { ...trainer, ...patch } })),
    ...[null, {}, { no: '187' }, { no: 187.1 }, { no: NaN }, { no: 188 }].map(companion => ({ ...data, companion })),
  ]) {
    const result = parseLoadout(value, roster);
    assert.deepEqual(result.selection, defaultSelection);
    assert.ok(result.warning);
  }
});

test('mock query accepts individual overrides and uses the actual, non-contiguous catalog', () => {
  const read = (query: string) => mockSelection(new URLSearchParams(query), roster);
  assert.deepEqual(read(''), { selection: { trainer: 'blue', skin: 'classic', companion: 174 } });
  assert.deepEqual(read('trainer=orange&knight=1&sprite=249'), { selection: { trainer: 'orange', skin: 'knight', companion: 249 } });
  assert.deepEqual(read('sprite=129'), { selection: { ...defaultSelection, companion: 129 } });
  for (const query of ['trainer=purple&sprite=188', 'sprite=', 'sprite=0x81', 'knight=yes'])
    assert.ok(read(query).warning);
});
