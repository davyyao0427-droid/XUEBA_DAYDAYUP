import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const entry = fileURLToPath(new URL('../tools/map-export/crop.mjs', import.meta.url));
const shipped = new URL('../assets/resources/maps/forest_1234_third.json', import.meta.url);
const raw = new URL('../tools/map-export/out/forest_1234_raw.json', import.meta.url);

test('重算草稿写到独立输出，并保留已验收地图与外部原始导出', (t) => {
  // The large local source dump is not part of a clean checkout.
  try {
    readFileSync(raw, { flag: 'r' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      t.skip('缺少本机种子 1234 原始导出');
      return;
    }
    throw error;
  }
  const before = readFileSync(shipped);
  const dir = mkdtempSync(join(tmpdir(), 'balance-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'result.json'),
    patch = join(dir, 'terrain.json');
  writeFileSync(patch, JSON.stringify({ minWallLift: 16 }));
  execFileSync(process.execPath, [entry, '--output', file, '--overrides', patch], { stdio: 'pipe' });
  const result = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(result.crop.wall.minLift, 16);
  assert.equal(result.seed, 1234);
  assert.ok(result.connectivity.reachableAfter >= result.connectivity.reachableBefore);
  assert.ok(result.ponds.filter((p: { coverage: string }) => p.coverage === 'complete').length >= 2);
  assert.deepEqual(readFileSync(shipped), before);
});
