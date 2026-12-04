// Render the two measured height fields offline with the project's Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import browserTools from '../codex/local-browser.cjs';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = name => JSON.parse(fs.readFileSync(path.join(root, name)));
const raw = read('tools/map-export/out/forest_1234_raw.json');
const { values } = parseArgs({ options: {
  chromium: {type: 'string'}, map: {type: 'string'}, output: {type: 'string'}, pondExtent: {type: 'string'},
} });
const map = values.map ? JSON.parse(fs.readFileSync(values.map)) : read('assets/resources/maps/forest_1234_third.json');
const pondExtent = Number(values.pondExtent ?? 1.3);
const full = { grid: { res: raw.res, cell: raw.cell, origin: [-raw.world / 2, -raw.world / 2],
  heights: raw.heights.base64 }, ponds: raw.ponds, routes: raw.educationAdventureRoutes };

function drawPreview({ full, map, pondExtent }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 976;
  const ctx = canvas.getContext('2d');
  const paper = '#f8f7ee', ink = '#19352e', muted = '#496158';
  const green = '#196340', red = '#a9402c', frame = '#ffce56', violet = '#743da0';
  const stops = [[4, 105, 147, 120], [10, 137, 163, 125], [18, 169, 180, 141],
    [29, 192, 183, 143], [40, 214, 199, 168], [49, 239, 224, 194]];
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const font = (size, weight = 400) => weight + ' ' + size + 'px "PingFang SC","Microsoft YaHei","Heiti SC",sans-serif';
  function text(s, x, y, size, color = ink, weight = 400, align = 'left') {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  }
  function line(points, color, width, dashes = []) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.setLineDash(dashes); ctx.stroke(); ctx.setLineDash([]);
  }
  function dot(x, y, radius, fill) {
    ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill();
  }
  function triangle(x, y, r, color) {
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8);
    ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }
  function pixels(grid, ponds, left, top, size, extent) {
    const bytes = Uint8Array.from(atob(grid.heights), c => c.charCodeAt(0));
    const view = new DataView(bytes.buffer), count = (grid.res + 1) ** 2;
    const heights = Float32Array.from({length: count}, (_, i) => view.getFloat32(i * 4, true));
    const mask = grid.pathMask ? Uint8Array.from(atob(grid.pathMask), c => c.charCodeAt(0)) : null;
    const image = ctx.createImageData(size, size), stride = grid.res + 1;
    const span = grid.res * grid.cell;
    const water = ponds.map(p => ({ ...p, radius2: (p.r * extent) ** 2 }));
    const scale = [];
    for (let j = 0; j <= 512; j++) {
      const h = 4 + j / 512 * 45;
      let upper = 1;
      while (upper < stops.length - 1 && stops[upper][0] < h) upper++;
      const a = stops[upper - 1], b = stops[upper], t = (h - a[0]) / (b[0] - a[0]);
      scale.push([1, 2, 3].map(k => a[k] + (b[k] - a[k]) * t));
    }
    for (let y = 0; y < size; y++) {
      const gz = (y + 0.5) * grid.res / size, iz = Math.floor(gz), fz = gz - iz;
      const wz = grid.origin[1] + gz * grid.cell;
      const nearby = water.filter(p => (wz - p.z) ** 2 <= p.radius2);
      for (let x = 0; x < size; x++) {
        const gx = (x + 0.5) * grid.res / size, ix = Math.floor(gx), fx = gx - ix;
        const at = stride * iz + ix, wx = grid.origin[0] + gx * grid.cell;
        const a = heights[at], b = heights[at + 1], c = heights[at + stride], d = heights[at + stride + 1];
        const h = (a + fx * (b - a)) * (1 - fz) + (c + fx * (d - c)) * fz;
        const dx = ((b - a) * (1 - fz) + (d - c) * fz) / grid.cell;
        const dz = ((c - a) * (1 - fx) + (d - b) * fx) / grid.cell;
        const slope = Math.hypot(dx, dz);
        const shade = clamp(0.96 + 0.32 * (dx * 0.48 + dz * 0.65) / Math.hypot(1, slope), 0.67, 1.22);
        const steepContour = slope > 0.74 && Math.abs(h / 2.3 - Math.round(h / 2.3)) < Math.min(0.20, slope * span / size / 4.6);
        const base = scale[clamp(Math.round((h - 4) * 512 / 45), 0, 512)];
        const tone = shade * (steepContour ? 0.68 : 1);
        let r = base[0] * tone, g = base[1] * tone, blue = base[2] * tone;
        if (mask && mask[at]) {
          const mix = mask[at] / 255 * 0.52;
          r += (249 - r) * mix; g += (219 - g) * mix; blue += (158 - blue) * mix;
        }
        const pond = nearby.find(p => (wx - p.x) ** 2 + (wz - p.z) ** 2 <= p.radius2 && h < p.level);
        if (pond) {
          const depth = clamp((pond.level - h) / 1.5, 0, 1);
          r = 77 - 35 * depth; g = 168 - 30 * depth; blue = 178 - 16 * depth;
        }
        const i = (y * size + x) * 4;
        image.data[i] = r; image.data[i + 1] = g; image.data[i + 2] = blue; image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, left, top);
  }

  function panel(data, left, detail) {
    const size = 648, top = 148, { grid } = data;
    const span = grid.cell * grid.res, scale = size / span;
    const pt = (x, z) => [left + (x - grid.origin[0]) * scale, top + (z - grid.origin[1]) * scale];
    const border = (cx, cz, limit) => {
      const [x0, y0] = pt(cx - limit, cz - limit), [x1, y1] = pt(cx + limit, cz + limit);
      return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
    };
    pixels(grid, data.ponds, left, top, size, detail ? pondExtent : 1.3);
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, size, size); ctx.clip();
    if (!detail) {
      const rect = border(...map.crop.center, map.crop.walkLim);
      ctx.beginPath(); ctx.rect(left, top, size, size);
      ctx.rect(rect[0][0], rect[0][1], rect[1][0] - rect[0][0], rect[2][1] - rect[0][1]);
      ctx.fillStyle = 'rgba(29,48,41,.20)'; ctx.fill('evenodd');
      line(border(0, 0, map.source.walkLim), '#f0f1d9', 1.5, [5, 6]);
      line(rect, '#544b31', 5); line(rect, frame, 3);
    } else {
      for (const p of map.props) {
        const [x, y] = pt(p.x, p.z);
        const solid = p.colliderR > 0;
        ctx.globalAlpha = solid ? 0.95 : 0.42;
        if (p.jumpable) dot(x, y, solid ? 2.65 : 1.35, green);
        else triangle(x, y, solid ? 3.1 : 1.7, red);
      }
      ctx.globalAlpha = 1;
      const rect = border(0, 0, map.crop.walkLim);
      line(rect, '#655b36', 2.8); line(rect, frame, 1.6);
    }
    for (const path of data.routes.paths) {
      const coords = path.map(p => pt(...p));
      line(coords, '#765b39', detail ? 3.3 : 2.7);
      line(coords, '#ffe8a4', detail ? 1.9 : 1.45);
    }
    function label(point, title, ox, oy, color) {
      const [x, y] = point, bx = x + ox, by = y + oy;
      ctx.font = font(16, 600);
      const w = ctx.measureText(title).width + 16, h = 26;
      const lx = ox < 0 ? bx - w : bx;
      line([[x, y], [bx, by]], color, 1.65);
      ctx.fillStyle = 'rgba(250,249,237,.96)'; ctx.fillRect(lx, by - h / 2, w, h);
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeRect(lx + 0.5, by - h / 2 + 0.5, w - 1, h - 1);
      text(title, lx + 8, by + 5.5, 16, color, 600);
    }
    for (const n of data.routes.nodes) {
      const p = pt(n.x, n.z), camp = n.id === 'camp';
      dot(...p, detail ? 6.3 : 4.2, '#263b32'); dot(...p, detail ? 4.4 : 2.6, camp ? '#fff9e4' : '#f3be54');
      if (camp) dot(...p, detail ? 2 : 1.2, '#274236');
      if (detail) {
        if (camp) label(p, '营地岔路 · 出生点', 26, -25, ink);
        if (n.id === 'flowers') label(p, '花径空地', -20, -18, ink);
        if (n.id === 'lookout') label(p, '林间观景点', 22, 24, ink);
      }
    }
    if (detail) for (const ramp of map.connectivity.ramps) {
      const a = pt(...ramp.from), b = pt(...ramp.to);
      line([a, b], '#fff7e0', 8); line([a, b], violet, 4);
      dot(...a, 3.5, violet); dot(...b, 3.5, violet);
      label(b, '补建坡道', 27, -17, violet);
    }
    const bar = detail ? 25 : 50, x = left + 17, y = top + size - 18;
    ctx.fillStyle = 'rgba(247,246,231,.90)'; ctx.fillRect(x - 5, y - 24, bar * scale + 10, 32);
    text(bar + ' m', x, y - 6, 14, ink, 600);
    line([[x, y - 4], [x, y], [x + bar * scale, y], [x + bar * scale, y - 4]], ink, 2);
    ctx.restore();
    ctx.strokeStyle = '#7f8879'; ctx.lineWidth = 1; ctx.strokeRect(left + 0.5, top + 0.5, size - 1, size - 1);
  }

  ctx.fillStyle = paper; ctx.fillRect(0, 0, canvas.width, canvas.height);
  text('森林地图截取预览', 48, 62, 40, ink, 650);
  text('种子 1234   /   X 向右，−Z 向上', 1392, 58, 20, muted, 500, 'right');
  line([[48, 86], [1392, 86]], '#a2afa0', 1);
  text('原始森林', 48, 126, 26, ink, 650);
  text('可行走区 332 × 332 m', 696, 126, 20, muted, 500, 'right');
  text('截取后的森林', 744, 126, 26, ink, 650);
  text(`可行走区 ${2 * map.crop.walkLim} × ${2 * map.crop.walkLim} m`, 1392, 126, 20, muted, 500, 'right');
  panel(full, 48, false); panel(map, 744, true);
  text('虚线为原可行走边界，黄框为本次截取范围。', 48, 832, 19, muted);
  text(`黄框外为封边带，墙顶沿种子山脊抬升 ${map.crop.wall.minLift}–${map.crop.wall.maxLift} m。`, 744, 832, 19, muted);
  line([[48, 853], [1392, 853]], '#b7c1b2', 1);
  const row = 888;
  ctx.fillStyle = '#348ea1'; ctx.fillRect(48, row - 13, 19, 12);
  text('池塘水面', 76, row, 18);
  line([[200, row - 6], [225, row - 6]], '#765b39', 5);
  line([[200, row - 6], [225, row - 6]], '#ffe8a4', 2.5); text('原有小路', 236, row, 18);
  line([[365, row - 2], [385, row - 12]], violet, 4); text('补建坡道', 398, row, 18);
  dot(559, row - 6, 4.6, green); text('可跳高度', 572, row, 18);
  triangle(712, row - 6, 5.2, red); text('不可跳高度', 725, row, 18);
  text('实心大点有碰撞，淡色小点为可穿行装饰。', 1392, row, 18, muted, 400, 'right');
  text('地形高程', 48, 939, 18);
  const gradient = ctx.createLinearGradient(145, 0, 325, 0);
  for (const [v, r, g, b] of stops) gradient.addColorStop((v - 4) / 45, 'rgb(' + [r, g, b].join(',') + ')');
  ctx.fillStyle = gradient; ctx.fillRect(145, 925, 180, 12);
  text('4–49 m', 339, 939, 17, muted);
  line([[461, 934], [473, 926], [485, 932]], '#64644e', 2);
  text('陡崖等高线', 497, 939, 18);
  const pct = (100 * map.connectivity.reachableAfter / map.connectivity.total).toFixed(2);
  text('出生点可达 ' + pct + '%   ·   ' + map.connectivity.ramps.length + ' 条补建坡道', 1392, 939, 18, ink, 500, 'right');
  return canvas.toDataURL('image/png').split(',')[1];
}

if (values.chromium) process.env.EXPLORE_CHROMIUM = values.chromium;
const browser = await browserTools.launchBrowser();
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const png = await page.evaluate(drawPreview, { full, map, pondExtent });
  const output = values.output ?? path.join(root, 'docs/map-preview.png');
  fs.writeFileSync(output, Buffer.from(png, 'base64'));
  console.log(output + ' (1440 × 976)');
} finally {
  await browser.close();
}
