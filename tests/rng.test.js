import { test } from 'node:test';
import assert from 'node:assert/strict';

import { nextFloat, nextInt, normalizeSeed } from '../src/game/rng.js';

test('одинаковый seed даёт одинаковую последовательность', () => {
  const run = (seed) => {
    let state = normalizeSeed(seed);
    const values = [];
    for (let i = 0; i < 5; i += 1) {
      const result = nextFloat(state);
      values.push(result.value);
      state = result.state;
    }
    return values;
  };
  assert.deepEqual(run(42), run(42));
  assert.notDeepEqual(run(42), run(43));
});

test('nextFloat возвращает значения в [0, 1)', () => {
  let state = normalizeSeed(1);
  for (let i = 0; i < 10_000; i += 1) {
    const { value, state: next } = nextFloat(state);
    assert.ok(value >= 0 && value < 1, `value out of range: ${value}`);
    state = next;
  }
});

test('nextInt покрывает весь диапазон и не выходит за него', () => {
  let state = normalizeSeed(7);
  const seen = new Set();
  for (let i = 0; i < 1_000; i += 1) {
    const { value, state: next } = nextInt(state, 5);
    assert.ok(Number.isInteger(value) && value >= 0 && value < 5);
    seen.add(value);
    state = next;
  }
  assert.equal(seen.size, 5);
});

test('некорректные аргументы отклоняются', () => {
  assert.throws(() => normalizeSeed(NaN), TypeError);
  assert.throws(() => normalizeSeed(Infinity), TypeError);
  assert.throws(() => nextInt(0, 0), RangeError);
  assert.throws(() => nextInt(0, 1.5), RangeError);
});

test('normalizeSeed приводит к uint32', () => {
  assert.equal(normalizeSeed(-1), 0xffffffff);
  assert.equal(normalizeSeed(2 ** 32 + 5), 5);
  assert.equal(normalizeSeed(3.9), 3);
});
