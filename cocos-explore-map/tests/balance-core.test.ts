import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyBalance, forestLighting, getBalanceDefaults, resolveBalanceValues, validateBalance, type BalanceConfig } from '../assets/scripts/core/Balance';
import { ACTOR, BOSS, FOLLOW, MOTOR, WEAPON_BASE } from '../assets/scripts/core/Constants';
import { Combat } from '../assets/scripts/core/Combat';
import { effectiveness } from '../assets/scripts/core/DamageTable';
import { EnemyWorld } from '../assets/scripts/core/EnemyWorld';
import { SpawnDirector } from '../assets/scripts/core/SpawnDirector';
import { scoreSound } from '../assets/scripts/core/Sfx';
import { Inventory } from '../assets/scripts/core/Inventory';
import { makeSite } from '../assets/scripts/core/Interactables';
import { resolveSkill } from '../assets/scripts/core/VfxMap';
import { Pc } from '../assets/scripts/core/Pc';
import { companionSheet, trainerSheet } from '../assets/scripts/core/ActorAnimation';

function json(path: string) { return JSON.parse(readFileSync(new URL('../assets/' + path, import.meta.url), 'utf8')); }
const roster = json('bundles/companions/catalog.json').companions;
const skills = json('bundles/companions/vfx-map.json');
const items = json('resources/config/items.json').items;
const profile = (values: Record<string,number>): BalanceConfig => ({ version: 1, values });
const apply = (values: Record<string,number>) => applyBalance(profile(values), items, roster, skills);
afterEach(() => apply({}));

test('a draft is applied before spawning and clearing overrides restores shared objects and their arrays', () => {
  const phases = BOSS.phases, base = WEAPON_BASE.strike, data = getBalanceDefaults(items, roster, skills);
  apply({ 'MOTOR.walk': 7.5, 'BOSS.phases.0': .72, 'DAMAGE_TABLE.2.1': 1, 'WEAPON_BASE.strike.damage': 20, 'SITES.bossRadius': 6 });
  assert.equal(MOTOR.walk, 7.5);
  assert.equal(phases, BOSS.phases);
  assert.equal(phases[0], .72);
  assert.equal(base.damage, 20);
  assert.equal(effectiveness('雷','土'), 1);
  assert.equal(makeSite(0,'boss',0,0,0).r, 6);
  assert.deepEqual(getBalanceDefaults(items, roster, skills), data);
  apply({});
  assert.equal(phases[0], .66);
  assert.equal(base.damage, 17);
  assert.equal(MOTOR.walk, 6);
  assert.equal(effectiveness('雷','土'), 0);
});

test('individual companions inherit their template, the actual skill uses their override, and another companion keeps its template', () => {
  const values = { 'WEAPON_BASE.strike.cd': .8, 'COMPANION.129.cd': .6, 'COMPANION.129.damage': 40, 'COMBAT.critChance': 0 };
  const view = resolveBalanceValues(profile(values), items, roster, skills);
  assert.equal(view['COMPANION.129.cd'], .6);
  assert.equal(view['COMPANION.133.cd'], .8);
  assert.equal(WEAPON_BASE.strike.cd, .95);
  apply(values);
  const combat = new Combat(resolveSkill(skills,129), new Inventory([]), new Pc(1));
  assert.equal(combat.cooldownPeriod, .6);
  let damage = 0;
  combat.step(.42, {x:0,y:0,z:0}, [{id:1,x:1,y:0,z:0,radius:.2,element:'一般'}],
    {event: () => {}, hit: (_id,n) => {damage += n;}});
  assert.equal(damage, 40 * 1.3 * 1.25);
  combat.equip(resolveSkill(skills,133));
  assert.equal(combat.cooldownPeriod, .8);
});

test('wild overrides apply to spawned bodies and preview data without affecting a guardian of the same species', () => {
  const ground = { height: () => 0, limit: 96, colliders: [] };
  const sample = () => {
    const director = new SpawnDirector(roster, 1234), world = new EnemyWorld(director, 1234, ground);
    return { ordinary:world.spawn(237,0,0)!, guardian:world.spawn(237,1,1,{kind:'guardian'})!, director };
  };
  const original = sample();
  const values = { 'WILD.237.bst': 1250, 'WILD.237.spa': 2000 };
  const merged = resolveBalanceValues(profile({ ...values, 'ENEMIES.bstBase': 260 }), items, roster, skills);
  assert.equal(merged['WILD.237.bst'], 1250);
  assert.equal(merged['WILD.129.bst'], 296);
  apply(values);
  const current = sample();
  assert.equal(current.director.profile(237)!.bst, 1250);
  assert.ok(current.ordinary.maxHp > original.ordinary.maxHp && current.ordinary.damage > original.ordinary.damage);
  assert.equal(current.guardian.maxHp, original.guardian.maxHp);
  assert.equal(current.guardian.damage, original.guardian.damage);
});

test('item text, supply economics and upgrade offers reflect the same numbers used for play', () => {
  apply({ 'REWARDS.startGold': 5, 'REWARDS.rockMin': 12, 'REWARDS.rockMax': 12, 'REWARDS.cageBase': 7,
    'ITEMS.hearth-seed.mods.0.add': 26, 'ITEMS.hearth-seed.max': 1, 'WEAPON_UPGRADES.damage.value': .35 });
  const bag = new Inventory(items);
  assert.equal(bag.gold, 5);
  assert.equal(bag.rockGold(0), 12);
  assert.equal(bag.gold, 17);
  assert.ok(bag.release(174));
  assert.ok(bag.grant('hearth-seed'));
  assert.equal(bag.grant('hearth-seed'), false);
  assert.equal(bag.maxHp,126);
  assert.match(bag.items.find(i => i.id === 'hearth-seed')!.description,/26/);
  const combat = new Combat(resolveSkill(skills,129),bag,new Pc(1));
  let description = '';
  for (let i = 0; i < 20 && !description; i++) {
    const choices = combat.draft();
    description = choices.find(c => c.key === 'damage')?.description ?? '';
    combat.upgrade(choices[0]);
  }
  assert.match(description,/35%/);
});

test('animation rates scale real authored clips for the next actor sheet', () => {
  const companion = json('bundles/companions/174/animations.json'), trainer = json('bundles/trainers/classic/manifest.json');
  const pet = companionSheet(companion), hero = trainerSheet(trainer,'trainer_blue');
  apply({ 'ACTOR.companionAttackRate':2, 'ACTOR.trainerWalkRate':2 });
  assert.equal(companionSheet(companion).rows[0].attack![0].endMs, pet.rows[0].attack![0].endMs/2);
  assert.equal(trainerSheet(trainer,'trainer_blue').rows[0].walk[0].endMs, hero.rows[0].walk[0].endMs/2);
  assert.equal(ACTOR.companionIdleRate,1);
  const config = {'ACTOR.companionWalkRate':2, 'CLIP.174.walkRate':3};
  const preview = resolveBalanceValues(profile(config),items,roster,skills);
  assert.equal(preview['CLIP.174.walkRate'],3);
  assert.equal(preview['CLIP.173.walkRate'],2);
  apply(config);
  assert.equal(companionSheet(companion,174).rows[0].walk[0].endMs,pet.rows[0].walk[0].endMs / 3);
  assert.equal(companionSheet(companion,173).rows[0].walk[0].endMs,pet.rows[0].walk[0].endMs / 2);
});

test('malformed drafts, unused stats, unknown species, crossed phases and nonpositive loops cannot change a running configuration', () => {
  apply({ 'FOLLOW.angle': .9 });
  for (const input of [
    {version: 2, values:{}}, {version:1,values:null}, profile({'__proto__.bogus':2}), profile({'COMPANION.999.cd':1}),
    profile({'WILD.999.atk':1}), profile({'BLESSINGS.11.3':.8}), profile({'ITEMS.rain-knot.mods.1.mul':2}),
    profile({'WEAPON_BASE.beam.speed':4}), profile({'ENEMIES.cardPeriod.0':0}), profile({'REWARDS.goldPicks':99}),
    profile({'COMPANION.130.range':5}), profile({'BOSS.phases.1':.8}), profile({'MOTOR.walk':Number.NaN}),
  ]) {
    assert.ok(validateBalance(input, items, roster, skills).length, JSON.stringify(input));
    assert.throws(() => applyBalance(input as BalanceConfig, items, roster, skills));
    assert.equal(FOLLOW.angle,.9);
  }
});

test('cue controls tune one score including noise and note delays; a silent cue does not consume voices', () => {
  const before = scoreSound('bossStart',{},() => .5);
  const other = scoreSound('click');
  apply({ 'SFX_TUNING.bossStart.gain':.5, 'SFX_TUNING.bossStart.pitch':2, 'SFX_TUNING.bossStart.duration':1.5 });
  const altered = scoreSound('bossStart',{},() => .5);
  assert.equal(altered.length,before.length);
  before.forEach((base,i) => {
    assert.equal(altered[i].hz,base.hz * 2);
    assert.equal(altered[i].level,base.level * .5);
    assert.equal(altered[i].duration,base.duration * 1.5);
    assert.equal(altered[i].delay,base.delay * 1.5);
    assert.equal(altered[i].end,base.end);
  });
  assert.deepEqual(scoreSound('click'),other);
  apply({ 'SFX_TUNING.bossStart.gain':0 });
  assert.deepEqual(scoreSound('bossStart'),[]);
  apply({});
  assert.deepEqual(scoreSound('bossStart',{},() => .5),before);
});

test('reject per-frame runaway loops, excessive grid allocations and WebAudio-invalid profiles without constructing a scene', () => {
  for (const values of [
    {'WEAPON.maxDt':Number.MIN_VALUE}, {'ULTIMATE.storm.interval':0}, {'ULTIMATE.earth.step':0},
    {'REWARDS.challengeBase':1.5}, {'ENEMIES.gridCell':.05}, {'COMBAT_VFX.add':1_000_000_000},
    {'AUDIO.noiseSeconds':-1}, {'AUDIO.envelope.floor':0}, {'AUDIO.noiseOffset':2},
    {'AUDIO.compressor.ratio':.1}, {'ACTOR.airFrame':800}, {'CLIP.174.walkRate':0},
  ]) assert.ok(validateBalance(profile(values as Record<string,number>),items,roster,skills).length, JSON.stringify(values));
});

test('ordinary forest fog and sunlight use the actual map until explicitly changed for this run', () => {
  const lighting = json('resources/maps/forest_1234_third.json').lighting;
  const defaults = getBalanceDefaults();
  assert.deepEqual([defaults['FOREST_VIEW.fogNear'],defaults['FOREST_VIEW.fogFar']],lighting.fog);
  assert.deepEqual(['X','Y','Z'].map(k => defaults['FOREST_VIEW.sunDir'+k]),lighting.sunDir);
  const baseline = forestLighting(lighting);
  const other = { fog:[30,150], sunDir:[.2,.75,.2] };
  assert.equal(forestLighting(other).fogNear,30);
  apply({'FOREST_VIEW.fogNear': 15, 'FOREST_VIEW.fogFar':100, 'FOREST_VIEW.sunDirX':0,
    'FOREST_VIEW.sunDirY':1, 'FOREST_VIEW.sunDirZ':0});
  assert.deepEqual(forestLighting(lighting),{fogNear:15,fogFar:100,sunDir:[0,1,0]});
  assert.deepEqual(lighting.fog,[45,170]);
  for (const invalid of [
    {'FOREST_VIEW.fogNear':170}, {'FOREST_VIEW.fogFar':-1}, {'FOREST_VIEW.sunDirX':2},
    {'FOREST_VIEW.sunDirX':0,'FOREST_VIEW.sunDirY':0,'FOREST_VIEW.sunDirZ':0},
  ]) assert.ok(validateBalance(profile(invalid as Record<string,number>)).length);
  apply({});
  assert.deepEqual(forestLighting(lighting),baseline);
});
