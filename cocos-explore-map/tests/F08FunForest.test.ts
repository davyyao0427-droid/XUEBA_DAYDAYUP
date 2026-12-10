import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FunForest } from '../assets/scripts/game/FunForest';
import { FunSession, type BallKind } from '../assets/scripts/net/FunSession';
import type { FunTransport } from '../assets/scripts/net/FunApi';
import type { QuitReason } from '../assets/scripts/net/ForestBridge';
import { makeSite } from '../assets/scripts/core/Interactables';

const encounters = [
  {slot: 1, kind: 'cage', cardNo: 130, rarity: 'R', guaranteed: false},
  {slot: 2, kind: 'guard', cardNo: 205, rarity: 'SR', guaranteed: false},
  {slot: 0, kind: 'cage', cardNo: 132, rarity: 'R', guaranteed: true},
];
const ok = (data: unknown) => ({ status: 200, text: JSON.stringify(data) });
const id = 'cc000000000000000000000000000001';
function setup(transport?: (request: Parameters<FunTransport>[0]) => ReturnType<FunTransport> | undefined,
               refresh = () => 'fresh', report?: (name: string, fields: Record<string, unknown>) => void) {
  let elapsed = 0;
  const calls: string[] = [];
  const exits: [QuitReason, string | null][] = [];
  const session = new FunSession({apiBase:'http://127.0.0.1', userId:'21', session:'test', trainerId:'blue',
    skinId:'classic',deviceTier:'low', activeSprite:{cardNo:129,level:1},safeArea:{left:0,right:0,bottom:0,top:0},
    locale:'zh-CN',buildInfo:'debug'}, refresh, async req => {
    const path = new URL(req.url).pathname;
    calls.push(path);
    const custom = transport?.(req);
    if (custom) return custom;
    if (path.endsWith('/runs')) return ok({runId:id,levelMultiplier:1.5,encounters});
    if (path.endsWith('/dex')) return ok({cards:encounters.map(e => ({no:e.cardNo,name:String(e.cardNo),state:'unseen',pityMisses:2})),
      capture:{pityMisses:10,ballMultiplier:{normal:1,advanced:1.5,master:2.5}}});
    if (path.endsWith('/balls')) return ok({advanced:2,master:0});
    if (path.endsWith('/captures')) {
      const {slot,ballKind} = JSON.parse(req.body!) as {slot:number; ballKind:BallKind};
      return ok({slot,ballKind,hit:slot !== 1,pity:slot === 2,spriteId:slot === 1 ? null : 'sprite-'+slot});
    }
    if (path.endsWith('/finish')) return ok({won:JSON.parse(req.body!).won,elapsedMs:45000,sprites:[{cardNo:132,spriteId:'sprite-0'}]});
    throw new Error(path);
  }, () => elapsed, report);
  const flow = new FunForest(session, (why, run) => exits.push([why, run]));
  const cages = [makeSite(51,'cage',3,0,1), makeSite(57,'cage',9,0,6)];
  return {flow,session,exits,cages,calls,tick:(ms: number) => { elapsed += ms; }};
}

test('F08 game binds both cage models by slot, queues an early guardian and teaches the guaranteed first encounter', async () => {
  const {flow,session,cages,tick} = setup();
  await flow.open();
  flow.bind(cages, () => {});
  assert.equal(flow.page?.kind, 'tutorial');
  assert.deepEqual(cages.map(c => c.species), [132,130]);
  assert.equal(flow.cages.get(57)?.slot, 1);
  assert.equal(flow.guard?.cardNo, 205);
  flow.setPage();
  tick(29_999);
  flow.offer(flow.cages.get(51)!);
  flow.guardDefeated();
  flow.offerGuard();
  assert.equal(flow.page,undefined);
  assert.equal(flow.waitingForGuard,true);
  tick(1);
  flow.offerGuard();
  assert.deepEqual(flow.page,{kind:'choice',target:session.encounters.find(e => e.slot === 2)});
  flow.setPage();
  flow.guardDefeated();
  flow.offerGuard();
  assert.equal(flow.page, undefined);
});

test('F08 game presents waiting until receipt, normal success, miss and pity, and only offers each earned opportunity once', async () => {
  const {flow,session,calls,cages,tick} = setup();
  await flow.open();
  flow.bind(cages,() => {});
  flow.setPage();
  tick(30_000);
  for (const slot of [0,1,2]) {
    const target = session.encounters.find(e => e.slot === slot)!;
    flow.offer(target);
    await flow.throwBall('master');
    assert.equal(flow.page?.kind,'choice');
    const a = flow.throwBall('normal');
    const b = flow.throwBall('advanced');
    assert.equal(flow.page?.kind,'waiting');
    await Promise.all([a,b]);
    assert.deepEqual(flow.page,{kind:'result',target,receipt:session.captured(slot)});
    assert.equal(session.captured(slot)?.hit,slot !== 1);
    assert.equal(session.captured(slot)?.pity,slot === 2);
    flow.setPage();
    flow.offer(target);
    assert.equal(flow.page,undefined);
  }
  assert.equal(calls.filter(p => p.endsWith('/captures')).length,3);
});

test('F08 game reports real win, loss and voluntary exit, and passes the study navigation reason after defeat', async () => {
  for (const won of [true,false,null]) {
    const {flow,calls,exits} = setup();
    await flow.open();
    flow.setPage();
    const pending = flow.finish(won,12);
    assert.equal(flow.page?.kind,'finishing');
    await Promise.all([pending,flow.finish(won,22)]);
    assert.deepEqual(flow.page,{kind:'settlement',result:{won,elapsedMs:45000,sprites:[{cardNo:132,spriteId:'sprite-0'}]}});
    const reason = won === null ? 'exit' : won ? 'normal' : 'study';
    flow.leave(reason);
    assert.deepEqual(exits,[[reason,id]]);
    assert.equal(calls.filter(p => p.endsWith('/finish')).length,1);
  }
});

test('F08 game blocks denied starts, permits offline exploration and settles offline without invented captures', async () => {
  for (const code of ['STRICT_DAY','OUT_OF_WINDOW','FUN_TIME_USED_UP','STUDY_FIRST']) {
    const {flow} = setup(async () => ({status:403,text:JSON.stringify({error:code})}));
    await flow.open();
    assert.deepEqual(flow.page,{kind:'denied',code});
    assert.equal(flow.session.canThrow,false);
  }
  const {flow, calls} = setup(async () => { throw Error('network'); });
  await flow.open();
  assert.equal(flow.page?.kind,'offline');
  flow.setPage();
  flow.guardDefeated();
  flow.offerGuard();
  assert.equal(flow.page,undefined);
  await flow.finish(false,46);
  assert.deepEqual(flow.page,{kind:'settlement',result:{won:false,elapsedMs:46000,sprites:[]}});
  assert.equal(calls.length,1);
});

test('F08 a portal tap exactly at 30 seconds offers the queued guard before accepting victory', async () => {
  const {flow,tick} = setup();
  await flow.open();
  flow.setPage();
  flow.guardDefeated();
  tick(29_999);
  assert.equal(flow.interceptPortal(),true);
  assert.equal(flow.page,undefined);
  tick(1);
  // Android touch dispatch may run before the next Interactables.update.
  assert.equal(flow.interceptPortal(),true);
  assert.deepEqual(flow.page,{kind:'choice',target:flow.guard});
  flow.setPage();
  assert.equal(flow.interceptPortal(),false);
});

test('F08 rejected capture and finish can return home after revoked credentials, account ban or a missing run', async () => {
  for (const path of ['/captures','/finish']) {
    for (const [status,code,reason] of [[401,'SESSION_INVALID','needLogin'],[403,'BANNED','BANNED'],[404,'NOT_FOUND','runUnavailable']] as const) {
      const {flow,cages,tick,exits} = setup(req => req.url.endsWith(path) ?
        Promise.resolve({status,text:JSON.stringify({error:code})}) : undefined,
        () => { throw Error('Host could not refresh the credential'); });
      await flow.open();
      flow.bind(cages,() => {});
      flow.setPage();
      if (path === '/captures') {
        tick(30_000);
        flow.offer(flow.cages.get(cages[0].id)!);
        await flow.throwBall('normal');
      } else {
        await flow.finish(false,50);
      }
      assert.deepEqual(flow.page,{kind:'denied',code:reason});
      assert.equal(flow.session.captured(0),undefined);
      flow.leave('exit');
      assert.deepEqual(exits,[['exit',id]]);
    }
  }
});

test('F08 abandoning an unconfirmed capture attempts a null finish and never presents a made-up receipt', async () => {
  const endings: unknown[] = [];
  const {flow,cages,tick,exits} = setup(req => {
    if (req.url.endsWith('/captures')) return Promise.reject(new Error('transport lost'));
    if (req.url.endsWith('/finish')) {
      endings.push(JSON.parse(req.body!));
      return Promise.reject(new Error('still disconnected'));
    }
  });
  await flow.open();
  flow.bind(cages,() => {});
  flow.setPage();
  tick(30_000);
  flow.offer(flow.cages.get(cages[0].id)!);
  await flow.throwBall('normal');
  assert.equal(flow.page?.kind,'retry');
  await Promise.all([flow.abandon(),flow.abandon()]);
  assert.deepEqual(endings,[{won:null}]);
  assert.deepEqual(exits,[['exit',id]]);
  assert.equal(flow.session.captured(0),undefined);
  assert.equal(flow.page?.kind,'leaving');
});

test('F08 returning during settlement keeps the chosen won value and leaves on a bounded deadline', async context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const endings: unknown[] = [];
  let finish: (value: {status:number;text:string}) => void;
  const {flow,exits} = setup(req => {
    if (req.url.endsWith('/finish')) {
      endings.push(JSON.parse(req.body!));
      return new Promise(resolve => {finish = resolve;});
    }
  });
  await flow.open();
  const pending = flow.finish(false,40);
  assert.equal(flow.page?.kind,'finishing');
  await Promise.resolve();
  const departing = flow.abandon();
  assert.equal(flow.page?.kind,'leaving');
  context.mock.timers.tick(1500);
  await departing;
  assert.deepEqual(exits,[['normal',id]]);
  assert.deepEqual(endings,[{won:false}]);
  finish!(ok({won:false,elapsedMs:40_000,sprites:[]}));
  await pending;
  assert.equal(flow.page?.kind,'leaving');
});


test('F10 a locally completed offline run reports its elapsed time once without a server receipt', async () => {
  const events: object[] = [];
  const {flow} = setup(async () => { throw Error('offline'); }, undefined, (name, fields) => events.push({name, fields}));
  await flow.open();
  flow.setPage();
  await flow.finish(false, 20);
  await flow.finish(false, 30);
  assert.deepEqual(events, [
    {name: 'fun_start_request', fields: {}},
    {name: 'fun_end', fields: {outcome: 'loss', elapsedMs: 20_000, offline: true}},
  ]);
});

test('Plaza08 each accepted settlement button reports its single enum and repeated or unavailable choices report nothing', async () => {
  for (const choice of ['replay', 'plaza', 'study'] as const) {
    const reports: { name: string; fields: Record<string, unknown> }[] = [];
    const { flow } = setup(undefined, undefined, (name, fields) => reports.push({ name, fields }));
    flow.chooseSettlement(choice);
    await flow.open();
    flow.setPage();
    const won = choice !== 'study';
    await flow.finish(won, 10);
    if (won) flow.chooseSettlement('study');
    flow.chooseSettlement(choice);
    flow.chooseSettlement(choice);
    assert.deepEqual(reports.filter(event => event.name === 'plaza_settlement_choice'), [
      { name: 'plaza_settlement_choice', fields: { choice } },
    ]);
  }
});
