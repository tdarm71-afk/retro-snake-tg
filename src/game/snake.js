// Чистая логика «змейки». Не зависит от браузера, Telegram и времени.
// Все функции принимают состояние и возвращают новое, не мутируя исходное.

import { nextInt, normalizeSeed } from './rng.js';

export const DIRECTIONS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
});

const OPPOSITE = Object.freeze({
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
});

export const STATUS = Object.freeze({
  PLAYING: 'playing',
  OVER: 'over',
  WON: 'won',
});

export const MIN_SPEED_LEVEL = 1;
export const MAX_SPEED_LEVEL = 9;

/** Сколько поворотов можно «набрать» вперёд между тиками. */
export const DIRECTION_QUEUE_LIMIT = 2;

/** На сколько сегментов вырастает змейка за одну еду. */
export const GROWTH_PER_FOOD = 1;

/**
 * Длительность одного тика симуляции для уровня скорости.
 * Уровень 1 — 400 мс, уровень 9 — 80 мс, линейно.
 * @param {number} speedLevel целое 1..9
 * @returns {number} миллисекунды
 */
export function getTickMs(speedLevel) {
  assertSpeedLevel(speedLevel);
  return 440 - speedLevel * 40;
}

/**
 * Очки за одну съеденную еду: чем выше скорость, тем больше.
 * @param {number} speedLevel целое 1..9
 * @returns {number}
 */
export function getFoodPoints(speedLevel) {
  assertSpeedLevel(speedLevel);
  return speedLevel;
}

/**
 * Создаёт новую игру. Змейка стоит горизонтально по центру поля
 * и смотрит вправо.
 *
 * @param {object} options
 * @param {number} options.seed начальное состояние ГПСЧ (обязательно)
 * @param {number} [options.width=20] ширина поля в клетках
 * @param {number} [options.height=12] высота поля в клетках
 * @param {number} [options.speedLevel=1] уровень скорости 1..9
 * @param {number} [options.initialLength=3] начальная длина змейки
 * @param {boolean} [options.wrap=true] true — выход за край появляется
 *   с другой стороны, false — край поля смертелен
 */
export function createGame({
  seed,
  width = 20,
  height = 12,
  speedLevel = 1,
  initialLength = 3,
  wrap = true,
} = {}) {
  assertPositiveInt(width, 'width');
  assertPositiveInt(height, 'height');
  assertPositiveInt(initialLength, 'initialLength');
  assertSpeedLevel(speedLevel);
  if (initialLength > width) {
    throw new RangeError(
      `initialLength (${initialLength}) must not exceed width (${width})`,
    );
  }
  if (initialLength >= width * height) {
    throw new RangeError('board must have at least one free cell for food');
  }

  const headX = Math.floor((width + initialLength - 1) / 2);
  const y = Math.floor(height / 2);
  const snake = [];
  for (let i = 0; i < initialLength; i += 1) {
    snake.push({ x: headX - i, y });
  }

  const base = {
    width,
    height,
    wrap: Boolean(wrap),
    speedLevel,
    snake,
    direction: 'right',
    directionQueue: [],
    growth: 0,
    score: 0,
    foodEaten: 0,
    status: STATUS.PLAYING,
    food: null,
    rngState: normalizeSeed(seed),
  };

  const { food, rngState } = spawnFood(base.snake, width, height, base.rngState);
  return { ...base, food, rngState };
}

/**
 * Ставит поворот в очередь. Поворот сравнивается с последним
 * запланированным направлением (а не с текущим), поэтому два быстрых
 * нажатия между тиками не дают развернуться на 180° в собственное тело.
 * Повтор того же направления и разворот назад игнорируются.
 *
 * @param {object} state
 * @param {'up'|'down'|'left'|'right'} direction
 * @returns {object} новое состояние (или то же, если поворот отброшен)
 */
export function queueDirection(state, direction) {
  if (!Object.hasOwn(DIRECTIONS, direction)) {
    throw new TypeError(`unknown direction: ${direction}`);
  }
  if (state.status !== STATUS.PLAYING) return state;
  if (state.directionQueue.length >= DIRECTION_QUEUE_LIMIT) return state;

  const last = state.directionQueue.length > 0
    ? state.directionQueue[state.directionQueue.length - 1]
    : state.direction;
  if (direction === last || direction === OPPOSITE[last]) return state;

  return { ...state, directionQueue: [...state.directionQueue, direction] };
}

/**
 * Один тик симуляции: сдвиг змейки, столкновения, еда.
 * @param {object} state
 * @returns {object} новое состояние
 */
export function step(state) {
  if (state.status !== STATUS.PLAYING) return state;

  const [direction = state.direction, ...directionQueue] = state.directionQueue;
  const delta = DIRECTIONS[direction];
  const head = state.snake[0];
  let nextHead = { x: head.x + delta.x, y: head.y + delta.y };

  if (!isInside(nextHead, state.width, state.height)) {
    if (!state.wrap) {
      return { ...state, direction, directionQueue, status: STATUS.OVER };
    }
    nextHead = {
      x: mod(nextHead.x, state.width),
      y: mod(nextHead.y, state.height),
    };
  }

  // Хвост освобождает клетку в этот же тик, только если змейка не растёт.
  // Поэтому «догнать» собственный хвост можно, а врезаться в растущий — нет.
  const tailMoves = state.growth === 0;
  const blocking = tailMoves ? state.snake.slice(0, -1) : state.snake;
  if (blocking.some((cell) => sameCell(cell, nextHead))) {
    return { ...state, direction, directionQueue, status: STATUS.OVER };
  }

  const snake = [nextHead, ...(tailMoves ? state.snake.slice(0, -1) : state.snake)];
  let growth = tailMoves ? 0 : state.growth - 1;
  let { score, foodEaten, food, rngState } = state;
  let status = STATUS.PLAYING;

  if (food && sameCell(food, nextHead)) {
    score += getFoodPoints(state.speedLevel);
    foodEaten += 1;
    growth += GROWTH_PER_FOOD;
    ({ food, rngState } = spawnFood(snake, state.width, state.height, rngState));
    if (food === null) status = STATUS.WON;
  }

  return {
    ...state,
    snake,
    direction,
    directionQueue,
    growth,
    score,
    foodEaten,
    food,
    rngState,
    status,
  };
}

/**
 * Выбирает клетку для еды равномерно среди свободных.
 * Если свободных клеток нет, возвращает food = null.
 */
function spawnFood(snake, width, height, rngState) {
  const occupied = new Set(snake.map((cell) => cell.y * width + cell.x));
  const free = [];
  for (let index = 0; index < width * height; index += 1) {
    if (!occupied.has(index)) free.push(index);
  }
  if (free.length === 0) return { food: null, rngState };

  const { value, state } = nextInt(rngState, free.length);
  const index = free[value];
  return { food: { x: index % width, y: Math.floor(index / width) }, rngState: state };
}

function isInside(cell, width, height) {
  return cell.x >= 0 && cell.x < width && cell.y >= 0 && cell.y < height;
}

function sameCell(a, b) {
  return a.x === b.x && a.y === b.y;
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function assertPositiveInt(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
}

function assertSpeedLevel(level) {
  if (!Number.isInteger(level) || level < MIN_SPEED_LEVEL || level > MAX_SPEED_LEVEL) {
    throw new RangeError(
      `speedLevel must be an integer ${MIN_SPEED_LEVEL}..${MAX_SPEED_LEVEL}, got ${level}`,
    );
  }
}
