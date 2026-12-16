import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  STATUS,
  DIRECTIONS,
  DIRECTION_QUEUE_LIMIT,
  GROWTH_PER_FOOD,
  createGame,
  queueDirection,
  step,
  getTickMs,
  getFoodPoints,
} from '../src/game/snake.js';
import { nextInt } from '../src/game/rng.js';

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
    assert.equal(state.growth, 0);
    assert.ok(state.food);
    assert.ok(!isOnSnake(state, state.food));
  });

  test('одинаковый seed — одинаковая еда', () => {
    assert.deepEqual(createGame({ seed: 5 }).food, createGame({ seed: 5 }).food);
  });

  test('некорректные параметры отклоняются', () => {
    assert.throws(() => createGame({ seed: 1, width: 0 }), RangeError);
    assert.throws(() => createGame({ seed: 1, height: 2.5 }), RangeError);
    assert.throws(() => createGame({ seed: 1, width: 2 ** 53 }), RangeError);
    assert.throws(() => createGame({ seed: 1, speedLevel: 0 }), RangeError);
    assert.throws(() => createGame({ seed: 1, speedLevel: 10 }), RangeError);
    assert.throws(() => createGame({ seed: 1, width: 3, initialLength: 4 }), RangeError);
    assert.throws(() => createGame({ seed: 1, width: 3, height: 1, initialLength: 3 }), RangeError);
    assert.throws(() => createGame({ seed: NaN }), TypeError);
    assert.throws(() => createGame(), TypeError);
  });

  test('слишком большое поле отклоняется до выделения памяти', () => {
    assert.throws(() => createGame({ seed: 1, width: 100_000, height: 100_000 }), RangeError);
    assert.throws(() => createGame({ seed: 1, width: 101, height: 100 }), RangeError);
    assert.doesNotThrow(() => createGame({ seed: 1, width: 100, height: 100 }));
  });

  test('wrap принимает только boolean', () => {
    assert.throws(() => createGame({ seed: 1, wrap: 'false' }), TypeError);
    assert.throws(() => createGame({ seed: 1, wrap: 0 }), TypeError);
    assert.throws(() => createGame({ seed: 1, wrap: null }), TypeError);
    assert.equal(createGame({ seed: 1, wrap: false }).wrap, false);
  });

  test('wrap со стороной поля 2 запрещён: ход через край неотличим от обычного', () => {
    assert.throws(() => createGame({ seed: 1, width: 2, height: 5, initialLength: 1 }), /side equals 2/);
    assert.throws(() => createGame({ seed: 1, width: 5, height: 2 }), /side equals 2/);
    assert.doesNotThrow(() => createGame({ seed: 1, width: 5, height: 2, wrap: false }));
    assert.doesNotThrow(() => createGame({ seed: 1, width: 3, height: 1, initialLength: 2 }));
    assert.doesNotThrow(() => createGame({ seed: 1, width: 1, height: 3, initialLength: 1 }));
  });

  test('стартовая позиция без безопасного хода отклоняется', () => {
    // Голова у правой стены, сверху и снизу стены, влево — разворот.
    assert.throws(
      () => createGame({ seed: 1, width: 3, height: 1, initialLength: 2, wrap: false }),
      /no safe first move/,
    );
    // С wrap та же конфигурация играбельна: справа — проход на свободную клетку.
    assert.doesNotThrow(
      () => createGame({ seed: 1, width: 3, height: 1, initialLength: 2, wrap: true }),
    );
  });

  test('не делит массивы между играми', () => {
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

  test('step не мутирует переданное состояние, включая очередь поворотов', () => {
    const state = queueDirection(
      queueDirection(
        gameWith({ snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 6, y: 4 } }),
        'up',
      ),
      'left',
    );
    assert.equal(state.directionQueue.length, 2, 'очередь непустая');
    const snapshot = structuredClone(state);

    step(state);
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

  test('неизвестное или нестроковое направление — ошибка', () => {
    const state = createGame({ seed: 1 });
    assert.throws(() => queueDirection(state, 'diagonal'), TypeError);
    assert.throws(() => queueDirection(state, 'toString'), TypeError);
    assert.throws(() => queueDirection(state, ['left']), TypeError);
    assert.throws(() => queueDirection(state, { toString: () => 'up' }), TypeError);
    assert.throws(() => queueDirection(state, undefined), TypeError);
  });

  test('после конца игры повороты не принимаются', () => {
    const state = gameWith({ status: STATUS.OVER });
    assert.equal(queueDirection(state, 'up'), state);
  });
});

describe('еда и рост', () => {
  test('съеденная еда даёт очки и рост в тот же тик', () => {
    const state = gameWith(
      { snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 6, y: 5 } },
      { speedLevel: 4 },
    );

    const next = step(state);
    assert.equal(next.score, 4);
    assert.equal(next.foodEaten, 1);
    assert.deepEqual(next.snake, cells([6, 5], [5, 5], [4, 5], [3, 5]), 'хвост остался на месте');
    assert.equal(next.growth, 0);

    const after = step(next);
    assert.equal(after.snake.length, 4, 'дальше длина не растёт');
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

  test('победа сразу после поедания еды в последней свободной клетке', () => {
    // Поле 3×2 без wrap, змейка из 5 клеток, свободна только (2, 1) — там еда.
    const state = gameWith(
      {
        snake: cells([1, 1], [0, 1], [0, 0], [1, 0], [2, 0]),
        direction: 'right',
        food: { x: 2, y: 1 },
      },
      { width: 3, height: 2, wrap: false },
    );
    const next = step(state);
    assert.equal(next.status, STATUS.WON);
    assert.equal(next.snake.length, 6);
    assert.equal(next.food, null);
    assert.equal(step(next), next, 'после победы симуляция стоит');
  });

  test('победа через край поля с wrap', () => {
    // Поле 3×1: голова у правого края, еда в единственной свободной клетке слева.
    const state = gameWith(
      { snake: cells([2, 0], [1, 0]), food: { x: 0, y: 0 } },
      { width: 3, height: 1, initialLength: 2 },
    );
    const next = step(state);
    assert.equal(next.status, STATUS.WON);
    assert.deepEqual(next.snake, cells([0, 0], [2, 0], [1, 0]));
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

  test('через край с wrap можно войти в клетку уходящего хвоста', () => {
    // Поле 3×3: змейка во всю ширину средней строки, голова у правого края,
    // хвост в (0, 1) — ровно там, куда голова попадёт через край.
    const state = gameWith(
      { snake: cells([2, 1], [1, 1], [0, 1]), food: { x: 0, y: 0 } },
      { width: 3, height: 3, initialLength: 3 },
    );
    const next = step(state);
    assert.equal(next.status, STATUS.PLAYING);
    assert.deepEqual(next.snake, cells([0, 1], [2, 1], [1, 1]));
  });

  test('через край с wrap в клетку растущего хвоста — столкновение', () => {
    const state = gameWith(
      { snake: cells([2, 1], [1, 1], [0, 1]), growth: 1, food: { x: 0, y: 0 } },
      { width: 3, height: 3, initialLength: 3 },
    );
    assert.equal(step(state).status, STATUS.OVER);
  });

  test('после конца игры step ничего не меняет', () => {
    const state = gameWith({ status: STATUS.OVER });
    assert.equal(step(state), state);
  });
});

describe('инварианты на случайных партиях', () => {
  // Поля со стороной 2 с wrap запрещены (см. createGame), поэтому 3×2
  // гоняется только без wrap, а для wrap есть отдельное 3×3.
  const BOARDS = [
    { width: 3, height: 2, initialLength: 2, wraps: [false] },
    { width: 3, height: 3, initialLength: 2, wraps: [true, false] },
    { width: 4, height: 3, initialLength: 3, wraps: [true, false] },
    { width: 5, height: 5, initialLength: 3, wraps: [true, false] },
  ];
  const DIRECTION_NAMES = Object.keys(DIRECTIONS);

  function isAdjacent(a, b, { width, height, wrap }) {
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    const ddx = wrap ? Math.min(dx, width - dx) : dx;
    const ddy = wrap ? Math.min(dy, height - dy) : dy;
    return ddx + ddy === 1;
  }

  function checkInvariants(state, initialLength, where) {
    const { width, height, snake, food } = state;
    const keys = new Set(snake.map((c) => `${c.x},${c.y}`));
    assert.equal(keys.size, snake.length, `${where}: змейка пересекает себя`);
    for (const c of snake) {
      assert.ok(c.x >= 0 && c.x < width && c.y >= 0 && c.y < height, `${where}: клетка вне поля`);
    }
    for (let i = 1; i < snake.length; i += 1) {
      assert.ok(isAdjacent(snake[i - 1], snake[i], state), `${where}: змейка разорвана`);
    }
    assert.equal(
      snake.length + state.growth,
      initialLength + state.foodEaten * GROWTH_PER_FOOD,
      `${where}: длина не соответствует съеденному`,
    );

    if (state.status === STATUS.PLAYING) {
      assert.ok(food, `${where}: идёт игра, но еды нет`);
      assert.ok(
        Number.isInteger(food.x) && Number.isInteger(food.y)
          && food.x >= 0 && food.x < width && food.y >= 0 && food.y < height,
        `${where}: еда вне поля (${food.x}, ${food.y})`,
      );
      assert.ok(!keys.has(`${food.x},${food.y}`), `${where}: еда на змейке`);
      assert.ok(
        snake.length + state.growth < width * height,
        `${where}: идёт игра, но расти уже некуда`,
      );
    }
    if (state.status === STATUS.WON) {
      assert.equal(food, null);
      assert.equal(snake.length, width * height);
    }
  }

  // «Игрок» выбирает случайный ход среди тех, что не проигрывают сразу,
  // чтобы партии были длинными и регулярно доходили до победы.
  function chooseDirection(state, rngState) {
    const safe = DIRECTION_NAMES.filter(
      (d) => step(queueDirection(state, d)).status !== STATUS.OVER,
    );
    const pool = safe.length > 0 ? safe : DIRECTION_NAMES;
    const { value, state: next } = nextInt(rngState, pool.length);
    return { direction: pool[value], rngState: next };
  }

  for (const { wraps, ...board } of BOARDS) {
    for (const wrap of wraps) {
      test(`${board.width}×${board.height}, wrap=${wrap}`, () => {
        let wins = 0;
        for (let seed = 0; seed < 300; seed += 1) {
          let state = createGame({ seed, wrap, ...board });
          let playerRng = seed ^ 0x9e3779b9;
          checkInvariants(state, board.initialLength, `seed ${seed}, старт`);

          for (let tick = 0; tick < 500 && state.status === STATUS.PLAYING; tick += 1) {
            const choice = chooseDirection(state, playerRng);
            playerRng = choice.rngState;
            const prev = state;
            state = step(queueDirection(state, choice.direction));
            checkInvariants(state, board.initialLength, `seed ${seed}, тик ${tick}`);
            if (state.status === STATUS.OVER) {
              assert.deepEqual(state.snake, prev.snake, 'при проигрыше змейка не двигается');
            }
          }
          if (state.status === STATUS.WON) wins += 1;
        }
        if (board.width * board.height <= 6) {
          assert.ok(wins > 0, 'на маленьком поле партии должны доходить до победы');
        }
      });
    }
  }
});

describe('скорость и очки', () => {
  test('длительность тика по уровням', () => {
    const expected = { 1: 400, 2: 360, 3: 320, 4: 280, 5: 240, 6: 200, 7: 160, 8: 120, 9: 80 };
    for (const [level, ms] of Object.entries(expected)) {
      assert.equal(getTickMs(Number(level)), ms, `уровень ${level}`);
    }
  });

  test('очки за еду равны уровню', () => {
    assert.equal(getFoodPoints(1), 1);
    assert.equal(getFoodPoints(4), 4);
    assert.equal(getFoodPoints(9), 9);
  });

  test('некорректный уровень отклоняется', () => {
    assert.throws(() => getTickMs(0), RangeError);
    assert.throws(() => getTickMs(1.5), RangeError);
    assert.throws(() => getFoodPoints(10), RangeError);
  });
});
