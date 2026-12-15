import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  STATUS,
  DIRECTION_QUEUE_LIMIT,
  createGame,
  queueDirection,
  step,
  getTickMs,
  getFoodPoints,
} from '../src/game/snake.js';

/** Игра с подменёнными полями — удобно задавать нужную позицию. */
function gameWith(overrides, options = {}) {
  return { ...createGame({ seed: 1, ...options }), ...overrides };
}

const cells = (...pairs) => pairs.map(([x, y]) => ({ x, y }));

function isOnSnake(state, cell) {
  return state.snake.some((s) => s.x === cell.x && s.y === cell.y);
}

describe('createGame', () => {
  test('змейка по центру, смотрит вправо, еда не на змейке', () => {
    const state = createGame({ seed: 123, width: 20, height: 12 });
    assert.deepEqual(state.snake, cells([11, 6], [10, 6], [9, 6]));
    assert.equal(state.direction, 'right');
    assert.equal(state.status, STATUS.PLAYING);
    assert.equal(state.score, 0);
    assert.ok(state.food);
    assert.ok(!isOnSnake(state, state.food));
  });

  test('одинаковый seed — одинаковая еда', () => {
    assert.deepEqual(createGame({ seed: 5 }).food, createGame({ seed: 5 }).food);
  });

  test('некорректные параметры отклоняются', () => {
    assert.throws(() => createGame({ seed: 1, width: 0 }), RangeError);
    assert.throws(() => createGame({ seed: 1, height: 2.5 }), RangeError);
    assert.throws(() => createGame({ seed: 1, speedLevel: 0 }), RangeError);
    assert.throws(() => createGame({ seed: 1, speedLevel: 10 }), RangeError);
    assert.throws(() => createGame({ seed: 1, width: 3, initialLength: 4 }), RangeError);
    assert.throws(() => createGame({ seed: 1, width: 3, height: 1, initialLength: 3 }), RangeError);
    assert.throws(() => createGame({ seed: NaN }), TypeError);
    assert.throws(() => createGame(), TypeError);
  });

  test('не мутирует ничего снаружи и не делит массивы между играми', () => {
    const a = createGame({ seed: 1 });
    const b = createGame({ seed: 1 });
    assert.notEqual(a.snake, b.snake);
  });
});

describe('движение', () => {
  test('шаг сдвигает голову, длина не меняется', () => {
    const state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    const next = step(state);
    assert.deepEqual(next.snake, cells([6, 5], [5, 5], [4, 5]));
  });

  test('step не мутирует исходное состояние', () => {
    const state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    const snapshot = structuredClone(state);
    step(queueDirection(state, 'up'));
    assert.deepEqual(state, snapshot);
  });

  test('wrap: выход за правый край — появление слева', () => {
    const state = gameWith(
      { snake: cells([19, 3], [18, 3], [17, 3]), food: { x: 0, y: 0 } },
      { width: 20, height: 12 },
    );
    assert.deepEqual(step(state).snake[0], { x: 0, y: 3 });
  });

  test('wrap: выход за верхний край — появление снизу', () => {
    const state = gameWith(
      { snake: cells([4, 0], [4, 1], [4, 2]), direction: 'up', food: { x: 0, y: 5 } },
      { width: 20, height: 12 },
    );
    assert.deepEqual(step(state).snake[0], { x: 4, y: 11 });
  });

  test('без wrap: край поля — конец игры', () => {
    const state = gameWith(
      { snake: cells([19, 3], [18, 3], [17, 3]), food: { x: 0, y: 0 } },
      { width: 20, height: 12, wrap: false },
    );
    const next = step(state);
    assert.equal(next.status, STATUS.OVER);
    assert.deepEqual(next.snake, state.snake, 'змейка не уезжает за край');
  });
});

describe('очередь поворотов', () => {
  test('разворот на 180° игнорируется', () => {
    const state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    assert.equal(queueDirection(state, 'left'), state);
  });

  test('повтор текущего направления игнорируется', () => {
    const state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    assert.equal(queueDirection(state, 'right'), state);
  });

  test('два быстрых нажатия «вверх, влево» не разворачивают змейку в себя', () => {
    let state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    state = queueDirection(state, 'up');
    state = queueDirection(state, 'left');

    state = step(state);
    assert.equal(state.status, STATUS.PLAYING);
    assert.deepEqual(state.snake[0], { x: 5, y: 4 }, 'сначала вверх');

    state = step(state);
    assert.equal(state.status, STATUS.PLAYING);
    assert.deepEqual(state.snake[0], { x: 4, y: 4 }, 'потом влево');
  });

  test('«вверх, вниз» до тика: второй поворот отброшен как разворот', () => {
    let state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    state = queueDirection(state, 'up');
    state = queueDirection(state, 'down');
    assert.deepEqual(state.directionQueue, ['up']);
  });

  test(`очередь ограничена ${DIRECTION_QUEUE_LIMIT} поворотами`, () => {
    let state = gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 0, y: 0 } });
    state = queueDirection(state, 'up');
    state = queueDirection(state, 'left');
    state = queueDirection(state, 'down');
    assert.deepEqual(state.directionQueue, ['up', 'left']);
  });

  test('неизвестное направление — ошибка', () => {
    const state = createGame({ seed: 1 });
    assert.throws(() => queueDirection(state, 'diagonal'), TypeError);
    assert.throws(() => queueDirection(state, 'toString'), TypeError);
  });

  test('после конца игры повороты не принимаются', () => {
    const state = gameWith({ status: STATUS.OVER });
    assert.equal(queueDirection(state, 'up'), state);
  });
});

describe('еда и рост', () => {
  test('съеденная еда даёт очки и рост на следующем тике', () => {
    let state = gameWith(
      { snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 6, y: 5 } },
      { speedLevel: 4 },
    );

    state = step(state);
    assert.equal(state.score, getFoodPoints(4));
    assert.equal(state.foodEaten, 1);
    assert.equal(state.snake.length, 3, 'в тик поедания длина не меняется');
    assert.equal(state.growth, 1);

    state = step(state);
    assert.equal(state.snake.length, 4);
    assert.deepEqual(state.snake.at(-1), { x: 4, y: 5 }, 'хвост остался на месте');
    assert.equal(state.growth, 0);
  });

  test('новая еда никогда не появляется на змейке', () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const state = gameWith(
        { snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 6, y: 5 }, rngState: seed },
        { width: 8, height: 8 },
      );
      const next = step(state);
      assert.ok(next.food);
      assert.ok(!isOnSnake(next, next.food), `seed ${seed}: еда на змейке`);
    }
  });

  test('заполнение всего поля — победа', () => {
    // Поле 3×1: после двух съеденных еды змейка занимает все 3 клетки.
    let state = gameWith(
      { snake: cells([1, 0], [0, 0]), food: { x: 2, y: 0 } },
      { width: 3, height: 1, initialLength: 2 },
    );
    state = step(state);
    assert.equal(state.status, STATUS.PLAYING);
    assert.deepEqual(state.food, { x: 0, y: 0 }, 'единственная свободная клетка');

    state = step(state);
    assert.equal(state.snake.length, 3);
    assert.equal(state.status, STATUS.WON);
    assert.equal(state.food, null);
    assert.equal(step(state), state, 'после победы симуляция стоит');
  });
});

describe('столкновения с собой', () => {
  test('голова в тело — конец игры', () => {
    // Змейка-крючок: поворот вниз упирается в собственное тело.
    const state = gameWith({
      snake: cells([5, 5], [6, 5], [6, 6], [5, 6], [4, 6]),
      direction: 'left',
      food: { x: 0, y: 0 },
    });
    const next = step(queueDirection(state, 'down'));
    assert.equal(next.status, STATUS.OVER);
  });

  test('можно занять клетку, которую в этот тик освобождает хвост', () => {
    // Квадрат 2×2: голова идёт в клетку хвоста.
    const state = gameWith({
      snake: cells([5, 5], [6, 5], [6, 6], [5, 6]),
      direction: 'left',
      food: { x: 0, y: 0 },
    });
    const next = step(queueDirection(state, 'down'));
    assert.equal(next.status, STATUS.PLAYING);
    assert.deepEqual(next.snake, cells([5, 6], [5, 5], [6, 5], [6, 6]));
  });

  test('если змейка растёт, хвост не уходит — столкновение', () => {
    const state = gameWith({
      snake: cells([5, 5], [6, 5], [6, 6], [5, 6]),
      direction: 'left',
      growth: 1,
      food: { x: 0, y: 0 },
    });
    const next = step(queueDirection(state, 'down'));
    assert.equal(next.status, STATUS.OVER);
  });

  test('после конца игры step ничего не меняет', () => {
    const state = gameWith({ status: STATUS.OVER });
    assert.equal(step(state), state);
  });
});

describe('скорость и очки', () => {
  test('тик линейно ускоряется с уровнем', () => {
    assert.equal(getTickMs(1), 400);
    assert.equal(getTickMs(9), 80);
    for (let level = 1; level < 9; level += 1) {
      assert.ok(getTickMs(level + 1) < getTickMs(level));
    }
  });

  test('некорректный уровень отклоняется', () => {
    assert.throws(() => getTickMs(0), RangeError);
    assert.throws(() => getTickMs(1.5), RangeError);
    assert.throws(() => getFoodPoints(10), RangeError);
  });
});
