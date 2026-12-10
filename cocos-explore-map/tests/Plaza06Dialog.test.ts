import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { plazaDialog, type PlazaDialogKind, type PlazaLimit } from '../assets/scripts/game/PlazaDialog';

const strings = JSON.parse(readFileSync(new URL('../assets/resources/fun/strings.zh.json', import.meta.url), 'utf8'));

test('Plaza06 dialogs use the specified message and map each button to its destination', () => {
  const cases: [PlazaDialogKind, string, [string, string][]][] = [
    ['unavailable', '广场暂时进不去', [['重试', 'retry'], ['直接开始游戏', 'startForest']]],
    ['disconnected', '广场连接断开了', [['重试', 'retry'], ['直接开始游戏', 'startForest']]],
    ['replaced', '你的账号在别处进入了广场', [['知道了', 'return']]],
    ['idle', '你休息太久了', [['回到广场', 'reenter'], ['返回', 'return']]],
    ['timeUp', '今天的游戏时间用完啦', [['知道了', 'return']]],
    ['outOfWindow', '现在不在允许的时段', [['知道了', 'return']]],
    ['draining', '正在换一个广场', []],
  ];
  for (const [kind, text, actions] of cases) {
    const dialog = plazaDialog(kind);
    assert.equal(strings[dialog.message], text);
    assert.deepEqual(dialog.choices.map(choice => [strings[choice.caption], choice.action]), actions);
  }
});

test('Plaza06 matching refusal uses each original parent reason and acknowledges in place', () => {
  const limits: PlazaLimit[] = ['STRICT_DAY', 'OUT_OF_WINDOW', 'FUN_TIME_USED_UP', 'STUDY_FIRST'];
  for (const reason of limits) {
    const dialog = plazaDialog('matchDenied', reason);
    assert.equal(dialog.message, reason);
    assert.ok(strings[reason]);
    assert.deepEqual(dialog.choices.map(choice => [strings[choice.caption], choice.action]), [['知道了', 'dismiss']]);
  }
  assert.throws(() => plazaDialog('matchDenied'), /requires a parent-limit reason/);
});
