// Run with Node >= 22.18 and the project's local Playwright/Chromium. No HTTP server or audio device is used.
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import browserTools from '../codex/local-browser.cjs';

const rate = 48000;
const { values } = parseArgs({ options: { profile: { type: 'string' }, out: { type: 'string' } } });
const out = values.out ?? fileURLToPath(new URL('./out/', import.meta.url));
const asset = path => new URL('../../assets/' + path, import.meta.url);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const [profile, items, roster, skills] = await Promise.all([
  json(values.profile ?? asset('resources/config/balance.json')), json(asset('resources/config/items.json')),
  json(asset('bundles/companions/catalog.json')), json(asset('bundles/companions/vfx-map.json')),
]);
const modules = new Map();
for (const path of ['/core/Constants', '/core/Pc', '/core/Sfx', '/core/Balance', '/core/VfxMap', '/game/WebAudioSynth']) {
  const source = await readFile(new URL('../../assets/scripts' + path + '.ts', import.meta.url), 'utf8');
  modules.set(path, stripTypeScriptTypes(source));
}

function wav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // integer PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const browser = await browserTools.launchBrowser();
let staging;
try {
  await mkdir(out, { recursive: true });
  staging = await mkdtemp(join(out, '.bake-'));
  const page = await browser.newPage({ serviceWorkers: 'block' });
  // Answer all browser requests in-process, including the extensionless TypeScript imports.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://127.0.0.1') {
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
      if (modules.has(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: modules.get(url.pathname) });
    }
    return route.abort();
  });
  await page.goto('http://127.0.0.1/');
  const names = await page.evaluate(async ({ profile, items, roster, skills }) => {
    const { applyBalance } = await import('/core/Balance');
    applyBalance(profile, items.items, roster.companions, skills);
    return Object.keys((await import('/core/Constants')).AUDIO.recipes);
  }, { profile, items, roster, skills });
  const entries = names.map((name) => ({ file: name, name, options: {} }));
  // These five-element attacks have different native scores. Other elements share the base WAV.
  entries.push(
    { file: 'shot-water', name: 'shot', options: { element: '水' } },
    { file: 'shot-electric', name: 'shot', options: { element: '雷' } },
    { file: 'nova-ground', name: 'nova', options: { element: '土' } },
    { file: 'hit-effective', name: 'hit', options: { effectiveness: 2 } },
    { file: 'hit-resisted', name: 'hit', options: { effectiveness: .5 } },
    { file: 'hit-critical', name: 'hit', options: { critical: true } },
    { file: 'hit-mega', name: 'hit', options: { mega: true } },
    { file: 'shiny-extended', name: 'shiny', options: { extended: true } },
  );
  let frames = 0;
  for (const entry of entries) {
    const result = await page.evaluate(async ({ entry, rate }) => {
      const { AUDIO, SFX_TUNING } = await import('/core/Constants');
      const { Pc } = await import('/core/Pc');
      const { scoreSound } = await import('/core/Sfx');
      const { WebAudioSynth } = await import('/game/WebAudioSynth');
      // Keep each score's random pitches and noise independent of export order.
      const seed = [...entry.file].reduce((v, c) => (Math.imul(v, 31) + c.charCodeAt(0)) | 0, 1234);
      const rng = new Pc(seed), random = () => rng.next();
      const voices = scoreSound(entry.name, entry.options, random);
      const end = Math.max(0, ...voices.map((v) => v.delay + v.duration)) + AUDIO.envelope.stopTail;
      const context = new OfflineAudioContext(1, Math.ceil(end * rate), rate);
      const synth = new WebAudioSynth(context, context.destination, AUDIO.voices.desktop, random);
      if (synth.play(voices, 0) !== voices.length) throw new Error(entry.file + ': incomplete score');
      const buffer = await context.startRendering();
      const data = buffer.getChannelData(0), pcm = new Uint8Array(data.length * 2), view = new DataView(pcm.buffer);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        if (!Number.isFinite(data[i])) throw new Error(entry.file + ': invalid PCM');
        peak = Math.max(peak, Math.abs(data[i]));
        const sample = Math.min(1, Math.max(-1, data[i]));
        view.setInt16(i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
      if (SFX_TUNING[entry.name].gain !== 0 && !(peak > 1 / 32767)) throw new Error(entry.file + ': silent PCM');
      let bytes = '';
      for (let i = 0; i < pcm.length; i += 8192) bytes += String.fromCharCode(...pcm.subarray(i, i + 8192));
      return { pcm: btoa(bytes), frames: data.length };
    }, { entry, rate });
    const pcm = Buffer.from(result.pcm, 'base64');
    if (pcm.length !== result.frames * 2) throw new Error(entry.file + ': truncated PCM');
    await writeFile(join(staging, entry.file + '.wav'), wav(pcm));
    frames += result.frames;
  }
  for (const { file } of entries) await rename(join(staging, file + '.wav'), join(out, file + '.wav'));
  console.log(`Synthesized ${names.length} effects into ${entries.length} WAV files (PCM16 mono, ${rate} Hz, ${frames} frames).`);
  console.log(out);
} finally {
  await browser.close();
  if (staging) await rm(staging, { recursive: true, force: true });
}
