import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LocalQuizProvider, QuizQueue, type Question } from '../assets/scripts/core/QuizProvider';
import { Pc } from '../assets/scripts/core/Pc';

test('a wrong answer goes to the back, partial, repeated or reordered matches do not pass', () => {
  const a: Question = { id: 'q1', type: 'choice', prompt: '苹果', options: ['apple', 'pear'], answer: [0] };
  const b: Question = {
    id: 'q2',
    type: 'match',
    prompt: '配对',
    left: ['tea', 'rice'],
    options: ['米饭', '茶'],
    answer: [1, 0],
  };
  const q = new QuizQueue([a, b]);
  assert.equal(q.submit([1]), false);
  assert.equal(q.current, b);
  assert.equal(q.submit([1]), false);
  assert.equal(q.current, a);
  assert.equal(q.submit([0]), true);
  assert.equal(q.submit([0, 1]), false);
  assert.equal(q.submit([1, 1]), false);
  assert.equal(q.submit([1, 0]), true);
  assert.equal(q.done, true);
});

test('the shipped word bank provides distinct, answerable choice, match and order exercises', async () => {
  const bank: Question[] = JSON.parse(
    readFileSync(new URL('../assets/resources/quiz/local-bank.json', import.meta.url), 'utf8'),
  ).questions;
  assert.ok(bank.length >= 60);
  assert.equal(new Set(bank.map((q) => q.id)).size, bank.length);
  assert.deepEqual(new Set(bank.map((q) => q.type)), new Set(['choice', 'match', 'order']));
  for (const q of bank) {
    assert.equal(new Set(q.options).size, q.options.length);
    assert.equal(new Set(q.answer).size, q.answer.length);
    assert.ok(q.answer.every((n) => Number.isInteger(n) && n >= 0 && n < q.options.length));
    assert.equal(q.answer.length, q.type === 'choice' ? 1 : q.options.length);
    if (q.type === 'match') assert.equal(q.left!.length, q.options.length);
    if (q.type === 'order')
      assert.deepEqual(
        q.answer.map((i) => q.options[i]),
        [...q.options].sort(),
      );
  }
  const provider = new LocalQuizProvider(bank, new Pc(1234));
  for (const [kind, n] of [
    ['altar', 3],
    ['chest', 2],
  ] as const) {
    const drawn = await provider.getQuestions(kind, n);
    assert.equal(new Set(drawn.map((q) => q.id)).size, n);
  }
});

test('chests and altars share a shuffled round and boundary batches contain distinct questions', async () => {
  const bank: Question[] = JSON.parse(readFileSync(new URL('../assets/resources/quiz/local-bank.json', import.meta.url), 'utf8')).questions.slice(0, 7);
  const rounds = async (seed: number) => {
    const provider = new LocalQuizProvider(bank, new Pc(seed));
    const order: string[] = [];
    for (const size of [2, 3, 3, 2, 3, 7, 1]) {
      const batch = (await provider.getQuestions(size === 2 ? 'chest' : 'altar', size)).map(q => q.id);
      assert.equal(new Set(batch).size, size);
      order.push(...batch);
    }
    for (let i = 0; i < order.length; i += bank.length)
      assert.deepEqual(new Set(order.slice(i, i + bank.length)), new Set(bank.map(q => q.id)));
    return order;
  };
  assert.deepEqual(await rounds(1234), await rounds(1234));
  assert.notDeepEqual(await rounds(1234), await rounds(4321));
});
