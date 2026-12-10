import assert from 'node:assert/strict';
import test from 'node:test';
import { PlazaActorCache } from '../assets/scripts/game/PlazaActorCache';

function asset() {
  return { refs: 1, addRef() { this.refs++; }, decRef() { this.refs--; } };
}

test('Plaza06 两个席位在载入前后复用同一图集，离场只归还广场持有的引用', async () => {
  const original = asset(), cache = new PlazaActorCache();
  let requests = 0;
  const load = () => { requests++; return Promise.resolve(original); };
  const first = cache.load('trainers/blue', load);
  const second = cache.load('trainers/blue', load);
  assert.equal(first, second);
  assert.equal(await first, original);
  assert.equal(await cache.load('trainers/blue', load), original);
  assert.equal(requests, 1);
  assert.equal(original.refs, 2);
  cache.dispose();
  cache.dispose();
  assert.equal(original.refs, 1);
});

test('Plaza06 销毁期间仍在载入的图集在返回时释放，下一次进场独立持有', async () => {
  const original = asset();
  let finish!: (value: typeof original) => void;
  const old = new PlazaActorCache(), next = new PlazaActorCache();
  const pending = old.load('companions/159', () => new Promise<typeof original>(resolve => { finish = resolve; }));
  old.dispose();
  await next.load('companions/159', async () => original);
  finish(original);
  await pending;
  assert.equal(original.refs, 2);
  next.dispose();
  assert.equal(original.refs, 1);
  await assert.rejects(old.load('companions/159', async () => original));
});
