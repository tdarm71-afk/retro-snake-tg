import { test } from 'node:test';
import assert from 'node:assert/strict';

import { nextFloat, nextInt, nextUint32, normalizeSeed } from '../src/game/rng.js';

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

test('nextInt отбрасывает значения из неполного хвоста диапазона', () => {
  // Для max = 2^31 + 1 допустимы только uint32 < 2^31 + 1, т.е. ~половина.
  // Значит, примерно в половине случаев ГПСЧ должен сделать больше одного шага.
  const max = 2 ** 31 + 1;
  let rejected = 0;
  for (let seed = 0; seed < 200; seed += 1) {
    const { value, state } = nextInt(seed, max);
    assert.ok(Number.isInteger(value) && value >= 0 && value < max);
    const single = nextUint32(seed);
    if (state !== single.state) {
      rejected += 1;
      assert.ok(single.value >= max, 'отброшено только значение за границей');
    } else {
      assert.equal(value, single.value, 'без отбраковки значение берётся как есть');
    }
  }
  assert.ok(rejected > 50 && rejected < 150, `доля отбраковки неправдоподобна: ${rejected}/200`);
});

test('nextInt отбрасывает значение, равное limit (граница не включается)', () => {
  // Для max = 2 693 262 067: limit = 2^32 − (2^32 mod max) = max,
  // а первый выход ГПСЧ из состояния 1 равен ровно limit.
  const max = 2_693_262_067;
  const first = nextUint32(1);
  assert.equal(first.value, 2 ** 32 - (2 ** 32 % max), 'предусловие: первый выход = limit');

  assert.deepEqual(nextInt(1, max), { value: 11_749_833, state: 3_663_131_627 });
});

test('nextInt работает на границе max = 2^32', () => {
  const { value, state } = nextInt(9, 2 ** 32);
  const raw = nextUint32(9);
  assert.equal(value, raw.value);
  assert.equal(state, raw.state);
});

test('некорректные аргументы отклоняются', () => {
  assert.throws(() => normalizeSeed(NaN), TypeError);
  assert.throws(() => normalizeSeed(Infinity), TypeError);
  assert.throws(() => nextInt(0, 0), RangeError);
  assert.throws(() => nextInt(0, 1.5), RangeError);
  assert.throws(() => nextInt(0, 2 ** 32 + 1), RangeError);
});

test('normalizeSeed приводит к uint32', () => {
  assert.equal(normalizeSeed(-1), 0xffffffff);
  assert.equal(normalizeSeed(2 ** 32 + 5), 5);
  assert.equal(normalizeSeed(3.9), 3);
});
