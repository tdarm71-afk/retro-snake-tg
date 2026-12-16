import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { KEY_DIRECTIONS, keyToDirection, bindKeyboard } from '../src/input/keyboard.js';
import { SWIPE_THRESHOLD, swipeDirection, createSwipeTracker, bindSwipe } from '../src/input/swipe.js';
import { bindDpad } from '../src/input/dpad.js';
import { createGame, queueDirection, step, DIRECTIONS } from '../src/game/snake.js';

/** Фейковая цель событий: хранит слушателей и вызывает их по emit(). */
function fakeTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, props = {}) {
      const event = {
        type,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        ...props,
      };
      for (const fn of listeners.get(type) ?? []) fn(event);
      return event;
    },
    listenerCount() {
      return [...listeners.values()].reduce((n, set) => n + set.size, 0);
    },
  };
}

function collect() {
  const got = [];
  return { got, onDirection: (d) => got.push(d) };
}

describe('keyboard', () => {
  test('стрелки, WASD и цифры дают все четыре направления', () => {
    for (const [codes, direction] of [
      [['ArrowUp', 'KeyW', 'Digit2', 'Numpad8'], 'up'],
      [['ArrowDown', 'KeyS', 'Digit8', 'Numpad2'], 'down'],
      [['ArrowLeft', 'KeyA', 'Digit4', 'Numpad4'], 'left'],
      [['ArrowRight', 'KeyD', 'Digit6', 'Numpad6'], 'right'],
    ]) {
      for (const code of codes) assert.equal(keyToDirection({ code }), direction, code);
    }
    for (const direction of Object.values(KEY_DIRECTIONS)) assert.ok(Object.hasOwn(DIRECTIONS, direction));
  });

  test('чужие клавиши и сочетания с модификаторами игнорируются', () => {
    assert.equal(keyToDirection({ code: 'KeyQ' }), null);
    assert.equal(keyToDirection({ code: 'toString' }), null);
    assert.equal(keyToDirection({ code: 'KeyW', ctrlKey: true }), null);
    assert.equal(keyToDirection({ code: 'ArrowLeft', altKey: true }), null);
    assert.equal(keyToDirection({ code: 'KeyA', metaKey: true }), null);
  });

  test('bindKeyboard: направление, preventDefault, автоповтор, отписка', () => {
    const target = fakeTarget();
    const { got, onDirection } = collect();
    const unbind = bindKeyboard(target, onDirection);

    const arrow = target.emit('keydown', { code: 'ArrowUp' });
    assert.deepEqual(got, ['up']);
    assert.equal(arrow.defaultPrevented, true, 'стрелка не прокручивает страницу');

    const repeated = target.emit('keydown', { code: 'ArrowUp', repeat: true });
    assert.equal(repeated.defaultPrevented, true);
    assert.deepEqual(got, ['up'], 'автоповтор не дублирует');

    const other = target.emit('keydown', { code: 'KeyQ' });
    assert.equal(other.defaultPrevented, false, 'чужие клавиши не трогаем');

    unbind();
    assert.equal(target.listenerCount(), 0);
    target.emit('keydown', { code: 'ArrowDown' });
    assert.deepEqual(got, ['up']);
  });
});

describe('swipeDirection', () => {
  test('порог и преобладающая ось', () => {
    const t = SWIPE_THRESHOLD;
    assert.equal(swipeDirection(t - 1, 0), null);
    assert.equal(swipeDirection(t, 0), 'right');
    assert.equal(swipeDirection(-t, 5), 'left');
    assert.equal(swipeDirection(3, t), 'down');
    assert.equal(swipeDirection(-10, -t - 10), 'up');
    assert.equal(swipeDirection(t, t), null, 'ровно по диагонали — неоднозначно');
    assert.equal(swipeDirection(10, 0, 8), 'right', 'свой порог');
  });
});

describe('bindSwipe', () => {
  const pointer = (props) => ({ pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0, ...props });

  test('поворот сразу по прохождении порога, без отпускания пальца', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    surface.emit('pointerdown', pointer({ clientX: 100, clientY: 100 }));
    surface.emit('pointermove', pointer({ clientX: 110, clientY: 102 }));
    assert.deepEqual(got, []);
    surface.emit('pointermove', pointer({ clientX: 100 + SWIPE_THRESHOLD, clientY: 103 }));
    assert.deepEqual(got, ['right']);
  });

  test('один жест «вправо, затем вниз» — два поворота', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    surface.emit('pointerdown', pointer({ clientX: 0, clientY: 0 }));
    surface.emit('pointermove', pointer({ clientX: 30, clientY: 0 }));
    surface.emit('pointermove', pointer({ clientX: 32, clientY: 30 }));
    surface.emit('pointerup', pointer({ clientX: 32, clientY: 30 }));
    assert.deepEqual(got, ['right', 'down']);
  });

  /** Проводит жест по точкам (шаг ~1 px между заданными вершинами). */
  function drag(surface, points) {
    const [first, ...rest] = points;
    surface.emit('pointerdown', pointer({ clientX: first[0], clientY: first[1] }));
    let [px, py] = first;
    for (const [x, y] of rest) {
      const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py)));
      for (let i = 1; i <= steps; i += 1) {
        surface.emit('pointermove', pointer({
          clientX: px + ((x - px) * i) / steps,
          clientY: py + ((y - py) * i) / steps,
        }));
      }
      [px, py] = [x, y];
    }
    surface.emit('pointerup', pointer({ clientX: px, clientY: py }));
  }

  test('короткий L-жест со скруглённым углом: 55 вниз, затем 31 вправо — два поворота (ревью)', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    // вниз со слабым сносом, скруглённый угол, вправо
    drag(surface, [[0, 0], [2, 40], [4, 50], [8, 54], [14, 55], [35, 55]]);
    assert.deepEqual(got, ['down', 'right']);
  });

  test('длинный свайп по дуге большим пальцем — без ложного поворота', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    // 240 px вниз с плавным сносом вправо на 60 px (дуга)
    const arc = Array.from({ length: 25 }, (_, i) => [60 * (i / 24) ** 2, i * 10]);
    drag(surface, arc);
    assert.deepEqual(got, ['down']);
  });

  test('длинный прямой свайп даёт одно направление', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    drag(surface, [[0, 0], [-300, 4]]);
    assert.deepEqual(got, ['left']);
  });

  test('«лесенка» одним жестом: вниз, вправо, вниз', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    drag(surface, [[0, 0], [0, 40], [40, 40], [40, 80]]);
    assert.deepEqual(got, ['down', 'right', 'down']);
  });

  test('быстрый L-жест с редкими событиями: первое событие за порогом уже на углу (ревью, раунд 2)', () => {
    for (const points of [
      [[0, 0], [11, 55], [31, 55]],
      [[0, 0], [0, 20], [11, 55], [31, 55]],
      [[0, 0], [1, 30], [12, 55], [42, 56]],
    ]) {
      const { got, onDirection } = collect();
      const tracker = createSwipeTracker({ onDirection });
      const [[x0, y0], ...rest] = points;
      tracker.start(x0, y0);
      for (const [x, y] of rest) tracker.move(x, y);
      assert.deepEqual(got, ['down', 'right'], JSON.stringify(points));
    }
  });

  test('плавная дуга 76 вниз и 42 вправо — только поворот вниз (ревью, раунд 2)', () => {
    // x = 42·t², y = 76·t: в конце дуги движение вбок чуть больше, чем вниз
    for (const samples of [8, 20, 76, 200]) {
      const { got, onDirection } = collect();
      const tracker = createSwipeTracker({ onDirection });
      tracker.start(0, 0);
      for (let i = 1; i <= samples; i += 1) {
        const t = i / samples;
        tracker.move(42 * t * t, 76 * t);
      }
      assert.deepEqual(got, ['down'], `${samples} точек`);
    }
  });

  /**
   * Жест вниз, плавно заворачивающий вправо: угол от вертикали растёт от 0
   * до maxDeg на участке длиной length, затем tail пикселей по прямой.
   */
  function bend(maxDeg, length, tail = 0) {
    const points = [];
    let x = 0;
    let y = 0;
    for (let s = 1; s <= length + tail; s += 1) {
      const angle = (Math.min(s / length, 1) * maxDeg * Math.PI) / 180;
      x += Math.sin(angle);
      y += Math.cos(angle);
      points.push([x, y]);
    }
    return points;
  }

  function track(points) {
    const { got, onDirection } = collect();
    const tracker = createSwipeTracker({ onDirection });
    tracker.start(0, 0);
    for (const [x, y] of points) tracker.move(x, y);
    return got;
  }

  test('быстрый прямой свайп с наклоном даёт только поворот вниз', () => {
    assert.deepEqual(track([[20, 40], [25, 50]]), ['down']);
    assert.deepEqual(track([[21, 63], [25, 75]]), ['down']);
    assert.deepEqual(track([[23, 69], [24, 69]]), ['down'], 'дрожание в конце свайпа');
  });

  test('дуга большим пальцем, в конце вбок чуть больше, чем вниз, — без лишнего поворота', () => {
    for (const maxDeg of [50, 55, 60]) {
      const points = bend(maxDeg, 90);
      const [x, y] = points.at(-1);
      assert.deepEqual(track(points), ['down'], `дуга до ${maxDeg}°, итог ${x.toFixed(0)}→ ${y.toFixed(0)}↓`);
    }
  });

  /** Вниз на down, четверть окружности радиуса radius, вправо на right. */
  function corner(down, radius, right) {
    const points = [];
    for (let y = 1; y <= down; y += 1) points.push([0, y]);
    const steps = Math.max(1, Math.round((Math.PI * radius) / 2));
    for (let i = 1; i <= steps; i += 1) {
      const a = ((i / steps) * Math.PI) / 2;
      points.push([radius * (1 - Math.cos(a)), down + radius * Math.sin(a)]);
    }
    for (let x = 1; x <= right; x += 1) points.push([radius + x, down + radius]);
    return points;
  }

  test('скруглённый угол на 90° — оба поворота', () => {
    for (const [down, radius, right] of [[45, 10, 25], [30, 20, 20], [25, 30, 10], [40, 15, 26]]) {
      assert.deepEqual(track(corner(down, radius, right)), ['down', 'right'], `${down}↓ r${radius} ${right}→`);
    }
  });

  test('промежуточные точки getCoalescedEvents учитываются', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    surface.emit('pointerdown', pointer({}));
    // одно событие, внутри — весь L-жест
    const corner = [[0, 20], [0, 40], [0, 55], [15, 55], [31, 55]].map(([clientX, clientY]) => ({ clientX, clientY }));
    surface.emit('pointermove', pointer({ clientX: 31, clientY: 55, getCoalescedEvents: () => corner }));
    assert.deepEqual(got, ['down', 'right']);
  });

  test('после отпускания движения без нажатия не считаются', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    surface.emit('pointerdown', pointer({}));
    surface.emit('pointerup', pointer({}));
    surface.emit('pointermove', pointer({ clientX: 100 }));
    assert.deepEqual(got, []);
  });

  test('pointercancel и потеря захвата завершают жест', () => {
    for (const end of ['pointercancel', 'lostpointercapture']) {
      const surface = fakeTarget();
      const { got, onDirection } = collect();
      bindSwipe(surface, onDirection);
      surface.emit('pointerdown', pointer({}));
      surface.emit(end, pointer({}));
      surface.emit('pointermove', pointer({ clientX: 100 }));
      assert.deepEqual(got, [], end);
      // новый жест после этого работает
      surface.emit('pointerdown', pointer({ pointerId: 2 }));
      surface.emit('pointermove', pointer({ pointerId: 2, clientY: -100 }));
      assert.deepEqual(got, ['up'], end);
    }
  });

  test('второй палец не перехватывает жест', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    surface.emit('pointerdown', pointer({ pointerId: 1 }));
    surface.emit('pointerdown', pointer({ pointerId: 2, isPrimary: false, clientX: 50 }));
    surface.emit('pointermove', pointer({ pointerId: 2, clientX: 200 }));
    assert.deepEqual(got, []);
    surface.emit('pointermove', pointer({ pointerId: 1, clientX: -40 }));
    assert.deepEqual(got, ['left']);
  });

  test('жест не начинается на кнопке крестовины и с правой кнопки мыши', () => {
    const surface = fakeTarget();
    const { got, onDirection } = collect();
    bindSwipe(surface, onDirection);
    const onButton = { closest: (selector) => (selector === 'button' ? {} : null) };
    surface.emit('pointerdown', pointer({ target: onButton }));
    surface.emit('pointermove', pointer({ clientX: 100 }));
    surface.emit('pointerdown', pointer({ button: 2 }));
    surface.emit('pointermove', pointer({ clientX: 100 }));
    assert.deepEqual(got, []);
  });

  test('захват указателя; ошибка захвата не ломает жест; отписка', () => {
    const captured = [];
    const surface = fakeTarget({
      setPointerCapture(id) {
        captured.push(id);
        throw new Error('InvalidPointerId');
      },
    });
    const { got, onDirection } = collect();
    const unbind = bindSwipe(surface, onDirection);
    surface.emit('pointerdown', pointer({ pointerId: 7 }));
    surface.emit('pointermove', pointer({ pointerId: 7, clientY: 40 }));
    assert.deepEqual(captured, [7]);
    assert.deepEqual(got, ['down']);
    unbind();
    assert.equal(surface.listenerCount(), 0);
  });
});

describe('bindDpad', () => {
  function button(direction, root) {
    const el = { dataset: { direction } };
    el.closest = (selector) => (selector === '[data-direction]' ? el : null);
    root.children.add(el);
    return el;
  }

  test('нажатие кнопки — направление сразу, без click', () => {
    const root = fakeTarget({ children: new Set(), contains(el) { return this.children.has(el); } });
    const { got, onDirection } = collect();
    const unbind = bindDpad(root, onDirection);
    for (const direction of ['up', 'left', 'down', 'right']) {
      const event = root.emit('pointerdown', { button: 0, target: button(direction, root) });
      assert.equal(event.defaultPrevented, true);
    }
    assert.deepEqual(got, ['up', 'left', 'down', 'right']);

    // мимо кнопок, правой кнопкой мыши, чужая кнопка — ничего
    root.emit('pointerdown', { button: 0, target: { closest: () => null } });
    root.emit('pointerdown', { button: 2, target: button('up', root) });
    const foreign = { dataset: { direction: 'up' } };
    foreign.closest = () => foreign;
    root.emit('pointerdown', { button: 0, target: foreign });
    assert.deepEqual(got, ['up', 'left', 'down', 'right']);

    assert.equal(root.emit('contextmenu').defaultPrevented, true);

    // Tab → Enter/пробел: только click с detail 0 (ревью)
    root.emit('click', { detail: 0, target: button('down', root) });
    assert.deepEqual(got, ['up', 'left', 'down', 'right', 'down']);
    // click после касания или мыши (detail ≥ 1) уже обработан pointerdown
    root.emit('click', { detail: 1, target: button('up', root) });
    root.emit('click', { detail: 0, target: { closest: () => null } });
    assert.deepEqual(got, ['up', 'left', 'down', 'right', 'down']);

    unbind();
    assert.equal(root.listenerCount(), 0);
  });
});

describe('ввод + логика: буфер поворотов', () => {
  test('два быстрых свайпа между тиками — U-образный поворот без разворота в себя', () => {
    let state = createGame({ seed: 1, width: 20, height: 12 });
    assert.equal(state.direction, 'right');
    const surface = fakeTarget();
    bindSwipe(surface, (d) => { state = queueDirection(state, d); });
    const p = (x, y) => ({ pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y });
    // вниз, затем влево — за один тик
    surface.emit('pointerdown', p(0, 0));
    surface.emit('pointermove', p(0, 30));
    surface.emit('pointermove', p(-30, 32));
    const head = state.snake[0];
    state = step(state);
    assert.equal(state.direction, 'down');
    assert.deepEqual(state.snake[0], { x: head.x, y: head.y + 1 });
    state = step(state);
    assert.equal(state.direction, 'left');
    assert.equal(state.status, 'playing');
  });

  test('поворот, отклонённый полной очередью, повторяется, пока палец движется (ревью, раунд 2)', () => {
    let state = createGame({ seed: 1, width: 20, height: 12 });
    const onDirection = (d) => {
      const next = queueDirection(state, d);
      const accepted = next !== state;
      state = next;
      return accepted;
    };
    const surface = fakeTarget();
    bindSwipe(surface, onDirection);
    const p = (x, y) => ({ pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y });
    // вниз, вправо, вниз — между двумя тиками; очередь вмещает два поворота
    surface.emit('pointerdown', p(0, 0));
    surface.emit('pointermove', p(0, 30));
    surface.emit('pointermove', p(30, 30));
    surface.emit('pointermove', p(30, 60));
    assert.deepEqual(state.directionQueue, ['down', 'right']);
    state = step(state);
    // палец продолжает вниз — непринятый поворот выдаётся снова
    surface.emit('pointermove', p(30, 64));
    assert.deepEqual(state.directionQueue, ['right', 'down']);
  });
});
