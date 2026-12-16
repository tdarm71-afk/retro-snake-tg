import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  createBitmap, setPixel, getPixel, fillRect, strokeRect, drawSprite,
} from '../src/render/bitmap.js';
import { GLYPHS, GLYPH_WIDTH, GLYPH_HEIGHT, drawText, measureText } from '../src/render/font.js';
import {
  CELL_SIZE, SPRITE_SIZE, HEAD_SPRITES, BODY_SPRITE, FOOD_SPRITE, HUD_PADDING, HUD_MIN_GAP,
  getLayout, getScoreDigits, cellToPixel, composeFrame,
} from '../src/render/frame.js';
import {
  getDotMetrics, fitScale, pixelSnapOffset, watchDevicePixelRatio, createLcdRenderer, DEFAULT_PALETTE,
} from '../src/render/lcd.js';
import { createScreen } from '../src/render/screen.js';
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
    // Эталоны заданы здесь, а не взяты из HEAD_SPRITES: тест должен падать,
    // если спрайты перепутаны местами. Участок 4×4 включает перемычку
    // к шее, поэтому видно, что рот — с противоположной от тела стороны.
    const layout = getLayout(OPTIONS.width, OPTIONS.height);
    const cases = {
      right: { snake: cells([5, 5], [4, 5]), from: [5, 5], expected: ['###.', '##..', '###.', '....'] },
      left: { snake: cells([5, 5], [6, 5]), from: [5, 5], expected: ['####', '.###', '####', '....'] },
      up: { snake: cells([5, 5], [5, 6]), from: [5, 5], expected: ['#.#.', '###.', '###.', '###.'] },
      down: { snake: cells([5, 5], [5, 4]), from: [5, 5], expected: ['###.', '###.', '#.#.', '....'] },
    };
    for (const [direction, { snake, from, expected }] of Object.entries(cases)) {
      const frame = composeFrame(gameWith({ snake, direction, food: null }, OPTIONS));
      const p = cellToPixel(layout, { x: from[0], y: from[1] });
      assert.deepEqual(region(frame, p.x, p.y, 4, 4), expected, direction);
    }
  });

  test('спрайты головы различаются для всех направлений', () => {
    const shapes = new Set(Object.values(HEAD_SPRITES).map((rows) => rows.join('|')));
    assert.equal(shapes.size, 4);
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

  test('на большом поле под счёт резервируется больше цифр', () => {
    // 100×100 × 9 = 90 000 → 5 цифр.
    assert.equal(getScoreDigits(100, 100), 5);
    assert.equal(getScoreDigits(20, 12), 4);
    const frame = composeFrame(gameWith({ score: 12345 }, { width: 100, height: 100 }));
    const expected = createBitmap(frame.width, 5);
    drawText(expected, '12345', 1, 0);
    const w = measureText('12345') + 1;
    assert.deepEqual(region(frame, 0, 1, w, 5), region(expected, 0, 0, w, 5));
  });

  test('узкое поле: кадр расширяется под HUD, счёт и уровень не пересекаются', () => {
    // Сценарий из ревью: поле 1×3 давало кадр шириной 7 и обрезало счёт.
    const state = gameWith(
      { snake: cells([0, 1]), food: { x: 0, y: 0 }, score: 0, speedLevel: 1 },
      { width: 1, height: 3, initialLength: 1 },
    );
    const frame = composeFrame(state);
    const expected = createBitmap(frame.width, 5);
    drawText(expected, '0000', 1, 0);
    drawText(expected, '1', frame.width - 4, 0);
    assert.deepEqual(region(frame, 0, 1, frame.width, 5), region(expected, 0, 0, frame.width, 5));
  });

  test('при любой ширине поля HUD помещается, а рамка поля — внутри кадра', () => {
    for (let width = 1; width <= 30; width += 1) {
      for (const height of [1, 3, 12]) {
        const layout = getLayout(width, height);
        const digits = getScoreDigits(width, height);
        const scoreEnd = HUD_PADDING + measureText('0'.repeat(digits)); // первый пиксель после счёта
        const levelStart = layout.width - HUD_PADDING - measureText('9');
        assert.ok(levelStart - scoreEnd >= HUD_MIN_GAP, `${width}×${height}: HUD тесный`);
        assert.ok(layout.frame.x >= 0, `${width}×${height}: рамка левее кадра`);
        assert.ok(layout.frame.x + layout.frame.width <= layout.width, `${width}×${height}: рамка правее кадра`);
        assert.equal(layout.origin.x, layout.frame.x + 2);
      }
    }
  });

  test('если кадр шире поля, рамка центрирована', () => {
    const layout = getLayout(1, 3);
    const left = layout.frame.x;
    const right = layout.width - (layout.frame.x + layout.frame.width);
    assert.ok(Math.abs(left - right) <= 1, `слева ${left}, справа ${right}`);
  });

  test('не мутирует состояние', () => {
    const state = createGame({ seed: 3, ...OPTIONS });
    const snapshot = structuredClone(state);
    composeFrame(state);
    assert.deepEqual(state, snapshot);
  });
});

describe('lcd: геометрия', () => {
  test('fitScale — наибольший целый масштаб, влезающий в область', () => {
    // 83×58, область 360×300 CSS px при dpr 3 → 1080×900 физ. px → min(13, 15) = 13.
    assert.equal(fitScale(83, 58, 360, 300, 3), 13);
    assert.equal(fitScale(83, 58, 360, 300, 1), 4);
    assert.equal(fitScale(83, 58, 83, 58, 1), 1, 'ровно впритык — масштаб 1');
    assert.equal(fitScale(83, 58, 360, 300, 0), 4, 'некорректный dpr считается за 1');
    assert.equal(fitScale(83, 58, 360, 300, NaN), 4);
  });

  test('fitScale возвращает 0, если кадр не помещается даже в масштабе 1', () => {
    assert.equal(fitScale(83, 58, 82, 300, 1), 0);
    assert.equal(fitScale(83, 58, 300, 57, 1), 0);
    assert.equal(fitScale(83, 58, 0, -20, 1.5), 0);
    assert.equal(fitScale(83, 58, NaN, 300, 1), 0);
    assert.equal(fitScale(83, 58, 55.4, 38.7, 1.5), 1, 'учитывает dpr: 83.1×58.05 физ. px');
  });

  test('fitScale никогда не превышает доступную область', () => {
    for (let w = 0; w < 1000; w += 37) {
      for (const dpr of [1, 1.5, 2, 2.625, 3]) {
        const s = fitScale(83, 58, w, 400, dpr);
        assert.ok(83 * s <= w * dpr && 58 * s <= 400 * dpr, `w=${w} dpr=${dpr}`);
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

  test('pixelSnapOffset переносит координату на границу физического пикселя', () => {
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    assert.equal(pixelSnapOffset(10, 2), 0);
    assert.ok(near(pixelSnapOffset(10.3, 2), 0.2), '20.6 → 21 физ. px');
    assert.ok(near(pixelSnapOffset(10.1, 2), -0.1), '20.2 → 20 физ. px');
    for (const dpr of [1, 1.5, 2.625, 3]) {
      for (let pos = 0; pos < 50; pos += 0.37) {
        const snapped = (pos + pixelSnapOffset(pos, dpr)) * dpr;
        assert.ok(near(snapped, Math.round(snapped)), `pos=${pos} dpr=${dpr}`);
        assert.ok(Math.abs(pixelSnapOffset(pos, dpr)) <= 0.5 / dpr + 1e-9);
      }
    }
  });
});

describe('lcd: watchDevicePixelRatio', () => {
  function fakeWindow(dpr) {
    const queries = [];
    const win = {
      devicePixelRatio: dpr,
      matchMedia(media) {
        const query = {
          media,
          listeners: new Set(),
          addEventListener: (type, fn) => type === 'change' && query.listeners.add(fn),
          removeEventListener: (type, fn) => type === 'change' && query.listeners.delete(fn),
        };
        queries.push(query);
        return query;
      },
    };
    const change = (next) => {
      win.devicePixelRatio = next;
      for (const fn of [...queries.at(-1).listeners]) fn();
    };
    return { win, queries, change };
  }

  test('срабатывает на каждую смену и переподписывается на новое значение', () => {
    const { win, queries, change } = fakeWindow(1.5);
    let calls = 0;
    const stop = watchDevicePixelRatio(() => { calls += 1; }, win);
    assert.equal(queries[0].media, '(resolution: 1.5dppx)');

    change(2.625);
    assert.equal(calls, 1);
    assert.equal(queries.at(-1).media, '(resolution: 2.625dppx)');
    assert.equal(queries[0].listeners.size, 0, 'старый запрос отписан');

    change(1);
    assert.equal(calls, 2);

    stop();
    assert.equal(queries.at(-1).listeners.size, 0, 'после отписки слушателей нет');
  });
});

describe('lcd: createLcdRenderer на фейковом canvas', () => {
  /** Контекст, который записывает заливки: какой стиль и какие прямоугольники. */
  function fakeContext() {
    const ctx = {
      fillStyle: null,
      ops: [],
      path: [],
      beginPath() { ctx.path = []; },
      rect(x, y, w, h) { ctx.path.push([x, y, w, h]); },
      fill() { ctx.ops.push({ op: 'fill', style: ctx.fillStyle, rects: ctx.path }); },
      fillRect(x, y, w, h) { ctx.ops.push({ op: 'fillRect', style: ctx.fillStyle, rect: [x, y, w, h] }); },
      createPattern(image, repetition) { return { pattern: image, repetition }; },
      // Сдвиг применяется к записываемым координатам — как у настоящего canvas.
      transform: [0, 0],
      setTransform(a, b, c, d, e, f) { ctx.transform = [e, f]; },
    };
    const shift = ([x, y, w, h]) => [x + ctx.transform[0], y + ctx.transform[1], w, h];
    const { rect, fillRect } = ctx;
    ctx.rect = (...args) => rect(...shift(args));
    ctx.fillRect = (...args) => fillRect(...shift(args));
    return ctx;
  }

  function fakeCanvas(rect = { left: 0, top: 0 }) {
    const ctx = fakeContext();
    return {
      ctx,
      width: 300,
      height: 150,
      style: {},
      getContext: () => ctx,
      getBoundingClientRect: () => rect,
    };
  }

  function setup({ rect, size = { width: 4, height: 3 }, ResizeObserverImpl = null } = {}) {
    const canvas = fakeCanvas(rect);
    const tiles = [];
    const renderer = createLcdRenderer(canvas, size, {
      createCanvas: () => {
        const tile = fakeCanvas();
        tiles.push(tile);
        return tile;
      },
      ResizeObserverImpl,
    });
    return { canvas, renderer, tiles };
  }

  /**
   * ResizeObserver, который ведёт себя как браузерный (проверено в Edge):
   *  - сообщает размер при первом наблюдении и дальше — только когда размер
   *    изменился относительно прошлого отчёта;
   *  - повторный observe() той же цели с теми же опциями — без эффекта,
   *    прошлый отчёт сохраняется (нового уведомления не будет);
   *  - после unobserve() прошлый отчёт забывается.
   * «Раскладка» — вызов flush().
   */
  function fakeResizeObserver({ supported = true } = {}) {
    const instances = [];
    const env = { deviceSize: null };
    class FakeResizeObserver {
      constructor(callback) {
        this.callback = callback;
        this.options = null;
        this.observing = false;
        this.lastReported = null;
        this.observeCalls = 0;
        this.disconnected = false;
        instances.push(this);
      }

      observe(target, options) {
        if (!supported) throw new RangeError('unsupported box');
        this.observeCalls += 1;
        if (this.observing && this.options?.box === options?.box) return; // как в Edge
        this.options = options;
        this.observing = true;
        this.lastReported = null; // первичное наблюдение
      }

      unobserve() {
        this.observing = false;
        this.lastReported = null;
      }

      disconnect() { this.observing = false; this.disconnected = true; }

      flush() {
        const size = env.deviceSize;
        if (!this.observing || !size) return;
        if (this.lastReported && this.lastReported[0] === size[0] && this.lastReported[1] === size[1]) return;
        this.lastReported = size;
        this.report(size[0], size[1]);
      }

      report(inlineSize, blockSize) {
        this.callback([{ devicePixelContentBoxSize: [{ inlineSize, blockSize }] }]);
      }
    }
    return { FakeResizeObserver, instances, env };
  }

  function bitmapWith(width, height, lit) {
    const b = createBitmap(width, height);
    for (const [x, y] of lit) setPixel(b, x, y);
    return b;
  }

  test('до resize draw ничего не рисует', () => {
    const { canvas, renderer } = setup();
    renderer.draw(createBitmap(4, 3));
    assert.equal(canvas.ctx.ops.length, 0);
  });

  test('resize задаёт буфер в физических пикселях и CSS-размер', () => {
    const { canvas, renderer } = setup({ size: { width: 83, height: 58 } });
    assert.equal(renderer.resize(360, 300, 3), true);
    assert.equal(renderer.scale, 13);
    assert.equal(canvas.width, 83 * 13);
    assert.equal(canvas.height, 58 * 13);
    assert.equal(canvas.style.width, `${(83 * 13) / 3}px`);
    assert.equal(canvas.style.height, `${(58 * 13) / 3}px`);
    assert.equal(canvas.style.display, '');
    assert.equal(renderer.resize(360, 300, 3), false, 'тот же масштаб — без пересборки');
  });

  test('draw: фон на весь буфер, затем тень и точки ровно по горящим пикселям', () => {
    const { canvas, renderer } = setup();
    renderer.resize(4 * 12, 3 * 12, 1); // масштаб 12: dot 10, gap 2, shadow 2
    canvas.ctx.ops = [];
    renderer.draw(bitmapWith(4, 3, [[0, 0], [3, 2]]));

    const [bg, shadow, ink] = canvas.ctx.ops;
    assert.equal(bg.op, 'fillRect');
    assert.deepEqual(bg.rect, [0, 0, 48, 36]);
    assert.equal(bg.style.repetition, 'repeat', 'фон — узор');

    assert.equal(shadow.style, DEFAULT_PALETTE.shadow);
    assert.deepEqual(shadow.rects, [[2, 2, 10, 10], [38, 26, 10, 10]]);

    assert.equal(ink.style, DEFAULT_PALETTE.ink);
    assert.deepEqual(ink.rects, [[0, 0, 10, 10], [36, 24, 10, 10]]);
    assert.equal(canvas.ctx.ops.length, 3);
  });

  test('узор фона — одна ячейка scale×scale, а не полноразмерный буфер', () => {
    const { renderer, tiles } = setup();
    renderer.resize(4 * 12, 3 * 12, 1);
    assert.equal(tiles.length, 1);
    assert.equal(tiles[0].width, 12);
    assert.equal(tiles[0].height, 12);
    const [bg, ghost] = tiles[0].ctx.ops;
    assert.deepEqual(bg, { op: 'fillRect', style: DEFAULT_PALETTE.background, rect: [0, 0, 12, 12] });
    assert.deepEqual(ghost, { op: 'fillRect', style: DEFAULT_PALETTE.ghost, rect: [0, 0, 10, 10] });
  });

  test('без зазора фон — сплошной цвет, тени нет на малых масштабах', () => {
    const { canvas, renderer, tiles } = setup();
    renderer.resize(4 * 2, 3 * 2, 1); // масштаб 2: gap 0, shadow 0
    canvas.ctx.ops = [];
    renderer.draw(bitmapWith(4, 3, [[1, 1]]));
    assert.equal(tiles.length, 0);
    assert.equal(canvas.ctx.ops[0].style, DEFAULT_PALETTE.background);
    assert.equal(canvas.ctx.ops.length, 2, 'фон + точки, без тени');
    assert.deepEqual(canvas.ctx.ops[1].rects, [[2, 2, 2, 2]]);
  });

  test('кадр не помещается — canvas убран из раскладки и не рисуется, потом восстанавливается', () => {
    const { canvas, renderer } = setup();
    renderer.resize(40, 30, 1);
    assert.equal(renderer.resize(3, 2, 1), true);
    assert.equal(renderer.scale, 0);
    assert.equal(canvas.style.display, 'none', 'display: none, а не visibility — место не занимает');
    canvas.ctx.ops = [];
    renderer.draw(createBitmap(4, 3));
    assert.equal(canvas.ctx.ops.length, 0);

    assert.equal(renderer.resize(40, 30, 1), true);
    assert.equal(canvas.style.display, '');
    renderer.draw(createBitmap(4, 3));
    assert.ok(canvas.ctx.ops.length > 0);
  });

  test('без device-pixel-content-box: сдвиг к сетке через position: relative, не transform', () => {
    const { canvas, renderer } = setup({ rect: { left: 10.3, top: 7 } });
    renderer.resize(40, 30, 2);
    assert.equal(canvas.style.position, 'relative');
    assert.match(canvas.style.left, /^[\d.e-]+px$/);
    assert.ok(Math.abs(parseFloat(canvas.style.left) - 0.2) < 1e-9);
    assert.equal(canvas.style.top, '', 'по вертикали уже выровнен');
    assert.equal(canvas.style.transform, undefined, 'transform не используется');

    const aligned = setup({ rect: { left: 10, top: 7 } });
    aligned.renderer.resize(40, 30, 2);
    assert.equal(aligned.canvas.style.left, '', 'уже выровнен — без сдвига');
  });

  test('device-pixel-content-box: буфер = точный размер canvas, кадр по центру', () => {
    const { FakeResizeObserver, instances, env } = fakeResizeObserver();
    const { canvas, renderer } = setup({ ResizeObserverImpl: FakeResizeObserver });
    assert.deepEqual(instances[0].options, { box: 'device-pixel-content-box' });

    renderer.resize(4 * 12 + 1, 3 * 12 + 1, 1);
    assert.equal(renderer.scale, 12);
    assert.equal(canvas.style.width, `${4 * 12 + 0.5}px`, 'полпикселя запаса');
    renderer.draw(bitmapWith(4, 3, [[0, 0]]));

    // Браузер округлил canvas до 50×37 физ. пикселей (кадр — 48×36).
    canvas.ctx.ops = [];
    env.deviceSize = [50, 37];
    instances[0].flush();
    assert.equal(canvas.width, 50);
    assert.equal(canvas.height, 37);
    const [bg, , ink] = canvas.ctx.ops;
    assert.deepEqual(bg.rect, [0, 0, 50, 37], 'фон — на весь буфер');
    assert.deepEqual(ink.rects, [[1, 0, 10, 10]], 'кадр сдвинут на floor((50 − 48) / 2) = 1');
  });

  test('device-pixel-content-box: размер вернулся к прежнему — буфер снова точный', () => {
    // Сценарий из ревью: масштаб сменился туда-обратно (или окно сжали и
    // восстановили), физический размер canvas — тот же, что в прошлом
    // отчёте, и браузер сам повторного события не присылает.
    const { FakeResizeObserver, instances, env } = fakeResizeObserver();
    const { canvas, renderer } = setup({ ResizeObserverImpl: FakeResizeObserver });
    env.deviceSize = [50, 37];
    renderer.resize(4 * 12 + 1, 3 * 12 + 1, 1);
    instances[0].flush();
    assert.equal(canvas.width, 50);

    renderer.resize(4 * 11 + 1, 3 * 11 + 1, 1); // масштаб 11 — буфер сброшен
    renderer.resize(4 * 12 + 1, 3 * 12 + 1, 1); // обратно 12 — буфер снова 48×36
    assert.equal(canvas.width, 48);
    instances[0].flush(); // размер прежний: без переподписки события бы не было
    assert.equal(canvas.width, 50);
    assert.equal(canvas.height, 37);
  });

  test('device-pixel-content-box: запас учитывается при выборе масштаба', () => {
    const { FakeResizeObserver } = fakeResizeObserver();
    const { canvas, renderer } = setup({ ResizeObserverImpl: FakeResizeObserver });
    // Ровно 48×36: кадр в масштабе 12 влез бы, но CSS-размер 48.5 — уже нет.
    renderer.resize(48, 36, 1);
    assert.equal(renderer.scale, 11);
    assert.ok(parseFloat(canvas.style.width) <= 48);
    assert.ok(parseFloat(canvas.style.height) <= 36);
  });

  test('device-pixel-content-box: ручной сдвиг на долю пикселя не применяется', () => {
    const { FakeResizeObserver } = fakeResizeObserver();
    const { canvas, renderer } = setup({ rect: { left: 10.3, top: 7.1 }, ResizeObserverImpl: FakeResizeObserver });
    renderer.resize(40, 30, 2);
    assert.equal(canvas.style.left, '');
    assert.equal(canvas.style.top, '');
    assert.equal(canvas.style.position, '');
  });

  test('device-pixel-content-box: устаревшие и неподходящие размеры игнорируются', () => {
    const { FakeResizeObserver, instances } = fakeResizeObserver();
    const { canvas, renderer } = setup({ ResizeObserverImpl: FakeResizeObserver });
    renderer.resize(4 * 12 + 1, 3 * 12 + 1, 1);
    instances[0].report(47, 36); // меньше кадра
    instances[0].report(96, 72); // от другого масштаба
    assert.equal(canvas.width, 48);
    assert.equal(canvas.height, 36);
  });

  test('без поддержки device-pixel-content-box — обычный буфер без запаса', () => {
    const { FakeResizeObserver, instances } = fakeResizeObserver({ supported: false });
    const { canvas, renderer } = setup({ ResizeObserverImpl: FakeResizeObserver });
    assert.equal(instances[0].disconnected, true);
    renderer.resize(4 * 12, 3 * 12, 1);
    assert.equal(canvas.style.width, '48px');
    assert.equal(canvas.width, 48);
  });

  test('кадр другого размера — ошибка', () => {
    const { renderer } = setup();
    renderer.resize(40, 30, 1);
    assert.throws(() => renderer.draw(createBitmap(5, 3)), RangeError);
  });
});

describe('screen: связка рендерера с раскладкой', () => {
  function fakeEnv({ dpr = 1, slotWidth = 120, slotHeight = 100, padding = 10 } = {}) {
    const listeners = new Map();
    const queries = [];
    const win = {
      devicePixelRatio: dpr,
      getComputedStyle: () => ({
        paddingLeft: `${padding}px`,
        paddingRight: `${padding}px`,
        paddingTop: `${padding}px`,
        paddingBottom: `${padding}px`,
      }),
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type, fn) => listeners.get(type) === fn && listeners.delete(type),
      matchMedia(media) {
        const query = {
          media,
          fns: new Set(),
          addEventListener: (type, fn) => query.fns.add(fn),
          removeEventListener: (type, fn) => query.fns.delete(fn),
        };
        queries.push(query);
        return query;
      },
    };
    // Дробный размер, как у getBoundingClientRect; clientWidth/Height
    // нарочно округлены — screen.js не должен ими пользоваться.
    const slot = {
      width: slotWidth,
      height: slotHeight,
      get clientWidth() { return Math.round(this.width); },
      get clientHeight() { return Math.round(this.height); },
      getBoundingClientRect() { return { width: this.width, height: this.height }; },
    };
    const bezel = { hidden: false };
    const slotObservers = [];
    class SlotObserver {
      constructor(callback) { this.callback = callback; slotObservers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.disconnected = true; }
    }
    const renderers = [];
    const ctxCanvas = {
      width: 0,
      height: 0,
      style: {},
      getContext: () => ({
        beginPath() {}, rect() {}, fill() {}, fillRect() {}, setTransform() {},
        createPattern: () => ({}),
      }),
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
    const createRenderer = (canvas, size) => {
      // Настоящий рендерер, но без ResizeObserver и с фейковым холстом узора.
      const r = createLcdRenderer(canvas, size, {
        createCanvas: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {} }) }),
        ResizeObserverImpl: null,
      });
      const draws = [];
      const wrapped = {
        get scale() { return r.scale; },
        resize: (...a) => r.resize(...a),
        draw: (b) => { draws.push(b); r.draw(b); },
        draws,
      };
      renderers.push(wrapped);
      return wrapped;
    };
    return { win, slot, bezel, slotObservers, SlotObserver, listeners, queries, createRenderer, renderers, canvas: ctxCanvas };
  }

  function makeScreen(env, frameSize = { width: 4, height: 3 }) {
    return createScreen({
      canvas: env.canvas,
      slot: env.slot,
      bezel: env.bezel,
      frameSize,
      win: env.win,
      createRenderer: env.createRenderer,
      ResizeObserverImpl: env.SlotObserver,
    });
  }

  test('вписывает кадр в область за вычетом padding корпуса', () => {
    const env = fakeEnv({ slotWidth: 120, slotHeight: 100, padding: 10 });
    const screen = makeScreen(env);
    // (120 − 20) / 4 = 25, (100 − 20) / 3 = 26.6 → 25
    assert.equal(screen.scale, 25);
    assert.equal(env.bezel.hidden, false);
    assert.equal(env.slotObservers[0].target, env.slot);
  });

  test('кадр не помещается — корпус скрыт; область выросла — показан снова', () => {
    const env = fakeEnv({ slotWidth: 120, slotHeight: 100 });
    const screen = makeScreen(env);
    env.slot.height = 22; // после padding остаётся 2 px < 3
    env.slotObservers[0].callback();
    assert.equal(screen.scale, 0);
    assert.equal(env.bezel.hidden, true);

    env.slot.height = 100;
    env.slotObservers[0].callback();
    assert.equal(env.bezel.hidden, false);
    assert.ok(screen.scale > 0);
  });

  test('смена dpr без события замечается при следующей отрисовке', () => {
    const env = fakeEnv({ dpr: 1.5 });
    const screen = makeScreen(env);
    const before = env.canvas.width;
    env.win.devicePixelRatio = 2.625; // ни matchMedia, ни resize не сработали
    screen.draw(createBitmap(4, 3));
    assert.notEqual(env.canvas.width, before, 'буфер пересчитан под новый dpr');
    assert.equal(env.renderers[0].draws.length, 1, 'кадр нарисован один раз');
  });

  test('событие resize окна и смена dpr через matchMedia пересчитывают размер', () => {
    const env = fakeEnv({ dpr: 1 });
    const screen = makeScreen(env);
    const scale1 = screen.scale;

    env.win.devicePixelRatio = 2;
    for (const fn of [...env.queries.at(-1).fns]) fn();
    assert.equal(screen.scale, scale1 * 2);

    env.slot.width = 60;
    env.listeners.get('resize')();
    assert.ok(screen.scale < scale1 * 2);
  });

  test('после пересчёта размера последний кадр перерисовывается', () => {
    const env = fakeEnv();
    const screen = makeScreen(env);
    const frame = createBitmap(4, 3);
    screen.draw(frame);
    env.slot.width = 80;
    env.slotObservers[0].callback();
    assert.equal(env.renderers[0].draws.at(-1), frame);
    assert.equal(env.renderers[0].draws.length, 2);
  });

  test('дробный размер области не округляется вверх', () => {
    // Кадр 4×3, padding 10: 20 + 3·25 − 0.25 = 94.75 по высоте.
    // По clientHeight (95) влез бы масштаб 25, по честной высоте — только 24.
    const env = fakeEnv({ slotWidth: 400, slotHeight: 94.75, padding: 10 });
    const screen = makeScreen(env);
    assert.equal(env.slot.clientHeight, 95, 'предусловие: clientHeight округлён вверх');
    assert.equal(screen.scale, 24);
  });

  test('после destroy отложенный draw ничего не пересчитывает и не рисует', () => {
    const env = fakeEnv({ dpr: 1 });
    const screen = makeScreen(env);
    const widthBefore = env.canvas.width;
    screen.destroy();

    screen.draw(createBitmap(4, 3)); // тот же dpr
    assert.equal(env.renderers[0].draws.length, 0, 'ничего не нарисовано');

    env.win.devicePixelRatio = 2; // новый dpr — раньше это запускало fit()
    screen.draw(createBitmap(4, 3));
    assert.equal(env.canvas.width, widthBefore, 'раскладка не пересчитана');
    assert.equal(env.renderers[0].draws.length, 0, 'ничего не нарисовано');
    assert.doesNotThrow(() => screen.destroy(), 'повторный destroy безопасен');
  });

  test('после destroy запоздавший колбэк ResizeObserver ничего не делает', () => {
    // Уведомление могло встать в очередь до disconnect().
    const env = fakeEnv({ dpr: 1 });
    const screen = makeScreen(env);
    const widthBefore = env.canvas.width;
    screen.destroy();
    env.win.devicePixelRatio = 2;
    env.slotObservers[0].callback();
    assert.equal(env.canvas.width, widthBefore);
  });

  test('destroy снимает все подписки', () => {
    const env = fakeEnv();
    const screen = makeScreen(env);
    screen.destroy();
    assert.equal(env.slotObservers[0].disconnected, true);
    assert.equal(env.listeners.has('resize'), false);
    assert.equal(env.queries.at(-1).fns.size, 0);
  });
});
