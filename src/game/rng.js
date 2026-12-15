// Детерминированный ГПСЧ (mulberry32) в чистом виде:
// состояние — это одно 32-битное число, функции возвращают новое состояние,
// ничего не мутируют. Так симуляцию можно воспроизвести по seed.

const UINT32_RANGE = 2 ** 32;

/**
 * Приводит произвольное число к валидному состоянию ГПСЧ (uint32).
 * @param {number} seed
 * @returns {number}
 */
export function normalizeSeed(seed) {
  if (!Number.isFinite(seed)) {
    throw new TypeError(`seed must be a finite number, got ${seed}`);
  }
  return Math.trunc(seed) >>> 0;
}

/**
 * Следующее псевдослучайное 32-битное беззнаковое целое.
 * @param {number} state uint32
 * @returns {{ value: number, state: number }}
 */
export function nextUint32(state) {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: (t ^ (t >>> 14)) >>> 0, state: nextState };
}

/**
 * Следующее псевдослучайное число в диапазоне [0, 1).
 * @param {number} state uint32
 * @returns {{ value: number, state: number }}
 */
export function nextFloat(state) {
  const { value, state: nextState } = nextUint32(state);
  return { value: value / UINT32_RANGE, state: nextState };
}

/**
 * Случайное целое в диапазоне [0, max) без смещения: значения из
 * неполного «хвоста» диапазона uint32 отбрасываются (rejection sampling).
 * Вероятность повтора на каждой итерации < 1/2, в среднем < 2 итераций.
 * @param {number} state uint32
 * @param {number} max целое в диапазоне 1..2^32
 * @returns {{ value: number, state: number }}
 */
export function nextInt(state, max) {
  if (!Number.isInteger(max) || max <= 0 || max > UINT32_RANGE) {
    throw new RangeError(`max must be an integer in 1..2^32, got ${max}`);
  }
  // Наибольшее кратное max, не превосходящее 2^32.
  const limit = UINT32_RANGE - (UINT32_RANGE % max);
  let current = state;
  for (;;) {
    const { value, state: nextState } = nextUint32(current);
    current = nextState;
    if (value < limit) return { value: value % max, state: current };
  }
}
