import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  createBitmap, setPixel, getPixel, fillRect, strokeRect, drawSprite,
} from '../src/render/bitmap.js';
import { GLYPHS, GLYPH_WIDTH, GLYPH_HEIGHT, drawText, measureText } from '../src/render/font.js';
import {
  CELL_SIZE, SPRITE_SIZE, HEAD_SPRITES, BODY_SPRITE, FOOD_SPRITE,
  getLayout, cellToPixel, composeFrame,
} from '../src/render/frame.js';
import { getDotMetrics, fitScale } from '../src/render/lcd.js';
import { createGame } from '../src/game/snake.js';

const cells = (...pairs) => pairs.map(([x, y]) => ({ x, y }));

/** Кадр как массив строк '#'/'.' — удобно сравнивать участки. */
function region(bitmap, x, y, width, height) {
  const rows = [];
  for (let dy = 0; dy < height; dy += 1) {
    let row = '';
    for (let dx = 0; dx < width; dx += 1) row += getPixel(bitmap, x + dx, y + dy) ? '#' : '.';
    rows.push(row);
  }
  return rows;
}

function countLit(bitmap) {
  return bitmap.pixels.reduce((sum, p) => sum + p, 0);
}

function gameWith(overrides, options = {}) {
  return { ...createGame({ seed: 1, ...options }), ...overrides };
}

describe('bitmap', () => {
  test('setPixel/getPixel и обрезка по границам', () => {
    const b = createBitmap(3, 2);
    setPixel(b, 2, 1);
    assert.equal(getPixel(b, 2, 1), true);
    assert.equal(getPixel(b, 0, 0), false);
    setPixel(b, 3, 0);
    setPixel(b, -1, 0);
    setPixel(b, 0, 2);
    assert.equal(countLit(b), 1, 'запись за границы игнорируется');
    assert.equal(getPixel(b, 5, 5), false);
  });

  test('fillRect обрезается по кадру, strokeRect рисует только периметр', () => {
    const b = createBitmap(4, 4);
    fillRect(b, 2, 2, 10, 10);
    assert.deepEqual(region(b, 0, 0, 4, 4), ['....', '....', '..##', '..##']);

    const s = createBitmap(4, 3);
    strokeRect(s, 0, 0, 4, 3);
    assert.deepEqual(region(s, 0, 0, 4, 3), ['####', '#..#', '####']);
  });

  test('drawSprite: # зажигает, . гасит, пробел не трогает', () => {
    const b = createBitmap(3, 1);
    fillRect(b, 0, 0, 3, 1);
    drawSprite(b, ['. #'], 0, 0);
    assert.deepEqual(region(b, 0, 0, 3, 1), ['.##']);
  });

  test('некорректный размер отклоняется', () => {
    assert.throws(() => createBitmap(0, 1), RangeError);
    assert.throws(() => createBitmap(1, 1.5), RangeError);
  });
});

describe('font', () => {
  test('все глифы 3×5 и состоят только из # и .', () => {
    for (const [ch, rows] of Object.entries(GLYPHS)) {
      assert.equal(rows.length, GLYPH_HEIGHT, `глиф ${ch}`);
      for (const row of rows) assert.match(row, new RegExp(`^[#.]{${GLYPH_WIDTH}}$`), `глиф ${ch}`);
    }
  });

  test('все цифры различимы', () => {
    const shapes = new Set(Object.values(GLYPHS).map((rows) => rows.join('|')));
    assert.equal(shapes.size, Object.keys(GLYPHS).length);
  });

  test('drawText рисует глифы с интервалом 1 пиксель', () => {
    const b = createBitmap(measureText('10'), GLYPH_HEIGHT);
    drawText(b, '10', 0, 0);
    assert.deepEqual(region(b, 0, 0, 7, 5), [
      '.#..###',
      '##..#.#',
      '.#..#.#',
      '.#..#.#',
      '###.###',
    ]);
  });

  test('measureText и неизвестные символы', () => {
    assert.equal(measureText(''), 0);
    assert.equal(measureText('0'), 3);
    assert.equal(measureText('0000'), 15);
    const b = createBitmap(10, 5);
    assert.throws(() => drawText(b, 'A', 0, 0), RangeError);
    assert.throws(() => drawText(b, 'toString', 0, 0), RangeError);
  });
});

describe('layout', () => {
  test('поле 20×12 даёт кадр 83×58', () => {
    const layout = getLayout(20, 12);
    assert.equal(layout.width, 83);
    assert.equal(layout.height, 58);
    assert.deepEqual(layout.frame, { x: 0, y: 7, width: 83, height: 51 });
  });

  test('крайние клетки отстоят от рамки на 1 пиксель с каждой стороны', () => {
    const layout = getLayout(20, 12);
    const first = cellToPixel(layout, { x: 0, y: 0 });
    const last = cellToPixel(layout, { x: 19, y: 11 });
    assert.equal(first.x - layout.frame.x, 2, 'рамка + зазор слева');
    assert.equal(first.y - layout.frame.y, 2, 'рамка + зазор сверху');
    const right = layout.frame.x + layout.frame.width - 1;
    const bottom = layout.frame.y + layout.frame.height - 1;
    assert.equal(right - (last.x + SPRITE_SIZE - 1), 2, 'зазор + рамка справа');
    assert.equal(bottom - (last.y + SPRITE_SIZE - 1), 2, 'зазор + рамка снизу');
  });
});

describe('composeFrame', () => {
  const OPTIONS = { width: 20, height: 12 };

  test('размер кадра совпадает с разметкой', () => {
    const state = createGame({ seed: 1, ...OPTIONS });
    const frame = composeFrame(state);
    const layout = getLayout(OPTIONS.width, OPTIONS.height);
    assert.equal(frame.width, layout.width);
    assert.equal(frame.height, layout.height);
  });

  test('рамка поля горит, зазор вдоль неё — нет', () => {
    const state = gameWith({ snake: cells([10, 6], [9, 6]), food: null }, OPTIONS);
    const frame = composeFrame(state);
    const { frame: f } = getLayout(OPTIONS.width, OPTIONS.height);
    for (let x = f.x; x < f.x + f.width; x += 1) {
      assert.ok(getPixel(frame, x, f.y), `верх рамки x=${x}`);
      assert.ok(getPixel(frame, x, f.y + f.height - 1), `низ рамки x=${x}`);
    }
    for (let y = f.y; y < f.y + f.height; y += 1) {
      assert.ok(getPixel(frame, f.x, y), `левый край рамки y=${y}`);
      assert.ok(getPixel(frame, f.x + f.width - 1, y), `правый край рамки y=${y}`);
    }
    // Внутренний зазор в 1 пиксель вдоль всей рамки пуст.
    for (let x = f.x + 1; x < f.x + f.width - 1; x += 1) {
      assert.ok(!getPixel(frame, x, f.y + 1), `зазор сверху x=${x}`);
      assert.ok(!getPixel(frame, x, f.y + f.height - 2), `зазор снизу x=${x}`);
    }
    for (let y = f.y + 1; y < f.y + f.height - 1; y += 1) {
      assert.ok(!getPixel(frame, f.x + 1, y), `зазор слева y=${y}`);
      assert.ok(!getPixel(frame, f.x + f.width - 2, y), `зазор справа y=${y}`);
    }
  });

  test('голова: рот смотрит по направлению движения', () => {
    const layout = getLayout(OPTIONS.width, OPTIONS.height);
    const shapes = {
      right: cells([5, 5], [4, 5]),
      left: cells([5, 5], [6, 5]),
      up: cells([5, 5], [5, 6]),
      down: cells([5, 5], [5, 4]),
    };
    for (const [direction, snake] of Object.entries(shapes)) {
      const frame = composeFrame(gameWith({ snake, direction, food: null }, OPTIONS));
      const p = cellToPixel(layout, snake[0]);
      assert.deepEqual(region(frame, p.x, p.y, 3, 3), [...HEAD_SPRITES[direction]], direction);
    }
  });

  test('тело и еда рисуются своими спрайтами', () => {
    const layout = getLayout(OPTIONS.width, OPTIONS.height);
    const state = gameWith(
      { snake: cells([5, 5], [4, 5], [3, 5]), food: { x: 12, y: 2 } },
      OPTIONS,
    );
    const frame = composeFrame(state);
    const body = cellToPixel(layout, { x: 3, y: 5 });
    assert.deepEqual(region(frame, body.x, body.y, 3, 3), [...BODY_SPRITE]);
    const food = cellToPixel(layout, state.food);
    assert.deepEqual(region(frame, food.x, food.y, 3, 3), [...FOOD_SPRITE]);
  });

  test('соседние сегменты соединены перемычкой, змейка — сплошная лента', () => {
    const layout = getLayout(OPTIONS.width, OPTIONS.height);
    // Г-образная змейка: голова (5,4) вверх, затем (5,5), (4,5).
    const state = gameWith(
      { snake: cells([5, 4], [5, 5], [4, 5]), direction: 'up', food: null },
      OPTIONS,
    );
    const frame = composeFrame(state);
    const p = cellToPixel(layout, { x: 4, y: 4 });
    // Участок 8×8 от клетки (4,4): (4,4) пусто, (5,4) голова, (4,5)-(5,5) тело.
    assert.deepEqual(region(frame, p.x, p.y, CELL_SIZE * 2, CELL_SIZE * 2), [
      '....#.#.',
      '....###.',
      '....###.',
      '....###.',
      '#######.',
      '#######.',
      '#######.',
      '........',
    ]);
  });

  test('через край (wrap) перемычки нет', () => {
    const layout = getLayout(OPTIONS.width, OPTIONS.height);
    const state = gameWith(
      { snake: cells([0, 3], [19, 3]), direction: 'right', food: null },
      OPTIONS,
    );
    const frame = composeFrame(state);
    const head = cellToPixel(layout, { x: 0, y: 3 });
    const tail = cellToPixel(layout, { x: 19, y: 3 });
    for (let dy = 0; dy < SPRITE_SIZE; dy += 1) {
      assert.ok(!getPixel(frame, head.x - 1, head.y + dy), 'зазор слева от головы');
      assert.ok(!getPixel(frame, tail.x + SPRITE_SIZE, tail.y + dy), 'зазор справа от хвоста');
    }
    // Ровно два спрайта, без лишних пикселей на поле.
    const fieldLit = countLit(frame) - countLit(composeFrame({ ...state, snake: [] }));
    assert.equal(fieldLit, 9 + 8, 'тело 9 пикселей + голова 8');
  });

  test('нет еды (победа) — на поле только змейка', () => {
    const withFood = composeFrame(gameWith({ snake: cells([5, 5]), food: { x: 1, y: 1 } }, OPTIONS));
    const withoutFood = composeFrame(gameWith({ snake: cells([5, 5]), food: null }, OPTIONS));
    assert.equal(countLit(withFood) - countLit(withoutFood), 5, 'крестик еды — 5 пикселей');
  });

  test('HUD: счёт с ведущими нулями слева, уровень справа', () => {
    const state = gameWith({ score: 42, speedLevel: 7 }, OPTIONS);
    const frame = composeFrame(state);
    const expected = createBitmap(frame.width, 5);
    drawText(expected, '0042', 1, 0);
    drawText(expected, '7', frame.width - 4, 0);
    assert.deepEqual(region(frame, 0, 1, frame.width, 5), region(expected, 0, 0, frame.width, 5));
  });

  test('счёт длиннее 4 цифр выводится целиком', () => {
    const frame = composeFrame(gameWith({ score: 123456 }, OPTIONS));
    const expected = createBitmap(frame.width, 5);
    drawText(expected, '123456', 1, 0);
    assert.deepEqual(region(frame, 0, 1, measureText('123456') + 1, 5),
      region(expected, 0, 0, measureText('123456') + 1, 5));
  });

  test('не мутирует состояние', () => {
    const state = createGame({ seed: 3, ...OPTIONS });
    const snapshot = structuredClone(state);
    composeFrame(state);
    assert.deepEqual(state, snapshot);
  });
});

describe('lcd: геометрия без canvas', () => {
  test('fitScale — наибольший целый масштаб, влезающий в область', () => {
    // 83×58, область 360×300 CSS px при dpr 3 → 1080×900 физ. px → min(13, 15) = 13.
    assert.equal(fitScale(83, 58, 360, 300, 3), 13);
    assert.equal(fitScale(83, 58, 360, 300, 1), 4);
    assert.equal(fitScale(83, 58, 10, 10, 1), 1, 'не меньше 1');
    assert.equal(fitScale(83, 58, 360, 300, 0), 4, 'некорректный dpr считается за 1');
    assert.equal(fitScale(83, 58, 360, 300, NaN), 4);
  });

  test('fitScale никогда не превышает доступную область', () => {
    for (let w = 83; w < 1000; w += 37) {
      for (const dpr of [1, 1.5, 2, 2.625, 3]) {
        const s = fitScale(83, 58, w, 400, dpr);
        if (s > 1) assert.ok(83 * s <= w * dpr && 58 * s <= 400 * dpr, `w=${w} dpr=${dpr}`);
      }
    }
  });

  test('getDotMetrics: зазор и тень появляются на крупных масштабах', () => {
    assert.deepEqual(getDotMetrics(1), { dot: 1, gap: 0, shadow: 0 });
    assert.deepEqual(getDotMetrics(4), { dot: 4, gap: 0, shadow: 1 });
    assert.deepEqual(getDotMetrics(6), { dot: 5, gap: 1, shadow: 1 });
    assert.deepEqual(getDotMetrics(12), { dot: 10, gap: 2, shadow: 2 });
    for (let s = 1; s <= 30; s += 1) {
      const m = getDotMetrics(s);
      assert.ok(m.dot >= 1 && m.dot + m.gap === s, `scale ${s}`);
    }
  });
});
