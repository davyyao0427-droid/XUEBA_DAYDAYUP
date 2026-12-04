import { execFile } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const scripts = join(root, 'tools/map-export');

export async function generateDraftMap({ values, outputDir }) {
  const raw = join(scripts, 'out/forest_1234_raw.json');
  try {
    await access(raw);
  } catch {
    throw new Error('缺少种子 1234 的原始导出 tools/map-export/out/forest_1234_raw.json，无法生成草稿地图。');
  }
  const dir = resolve(outputDir);
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, '.map-'));
  const terrain = Object.fromEntries(
    Object.entries(values)
      .filter(([k]) => k.startsWith('TERRAIN.'))
      .map(([k, v]) => [k.slice('TERRAIN.'.length), v]),
  );
  const map = join(temp, 'forest.json'),
    image = join(temp, 'preview.png'),
    patch = join(temp, 'terrain.json');
  try {
    await writeFile(patch, JSON.stringify(terrain));
    await run(process.execPath, [join(scripts, 'crop.mjs'), '--overrides', patch, '--output', map], {
      cwd: root,
      timeout: 60000,
    });
    const data = JSON.parse(await readFile(map, 'utf8'));
    const {
      total: walkable,
      reachableBefore,
      reachableAfter: reachable,
      largestRemaining,
      ramps,
    } = data.connectivity;
    const completePonds = data.ponds.filter((p) => p.coverage === 'complete').length;
    const required = ['camp', 'flowers', 'lookout'];
    const limit = data.crop.walkLim;
    const routeInside = required.every((id) =>
      data.routes.nodes.some((n) => n.id === id && Math.max(Math.abs(n.x), Math.abs(n.z)) <= limit),
    );
    if (!routeInside || completePonds < 2 || !(reachable > 0 && reachable <= walkable))
      throw new Error('出生点可达性、三个小路节点或两处完整池塘未通过检查。');
    await run(
      process.execPath,
      [
        join(scripts, 'preview.mjs'),
        '--map',
        map,
        '--output',
        image,
        '--pondExtent',
        String(terrain.pondExtent ?? 1.3),
      ],
      { cwd: root, timeout: 60000 },
    );
    const file = join(dir, 'forest.json'),
      preview = join(dir, 'preview.png');
    await rename(map, file);
    await rename(image, preview);
    return {
      file,
      preview,
      summary: {
        width: limit * 2,
        seed: data.seed,
        ponds: data.ponds.length,
        completePonds,
        routeInside,
        reachable,
        walkable,
        reachableBefore,
        largestRemaining,
        reachablePercent: (100 * reachable) / walkable,
        ramps: ramps.length,
        props: data.props.length,
        colliders: data.colliders.length,
        center: data.crop.center,
        shift: data.crop.shift,
      },
    };
  } catch (cause) {
    const detail = cause.stderr
      ?.trim()
      .split('\n')
      .find((line) => /^(Error|TypeError|browserType\.launch):/.test(line));
    throw new Error('草稿地图生成失败。' + (detail || cause.message), { cause });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
