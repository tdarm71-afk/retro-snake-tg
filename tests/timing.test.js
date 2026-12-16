import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createTickClock } from '../src/game/timing.js';

test('частота кадров не меняет число фиксированных шагов', () => {
  for (const interval of [10, 48, 120]) {
    const ticksAt = createTickClock(80);
    let ticks = 0;
    for (let time = 0; time <= 960; time += interval) ticks += ticksAt(time);
    assert.equal(ticks, 12, `кадр каждые ${interval} мс`);
  }
});

test('после долгой остановки время считается заново без накопленных шагов', () => {
  const ticksAt = createTickClock(240);
  assert.equal(ticksAt(300), 0);
  assert.equal(ticksAt(530), 0);
  assert.equal(ticksAt(3800), 0);
  assert.equal(ticksAt(3810), 0);
  assert.equal(ticksAt(4040), 1);
});
