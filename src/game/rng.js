// Детерминированный ГПСЧ (mulberry32) в чистом виде:
// состояние — это одно 32-битное число, функции возвращают новое состояние,
// ничего не мутируют. Так симуляцию можно воспроизвести по seed.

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
 * Следующее псевдослучайное число в диапазоне [0, 1).
 * @param {number} state uint32
 * @returns {{ value: number, state: number }}
 */
export function nextFloat(state) {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, state: nextState };
}

/**
 * Случайное целое в диапазоне [0, max).
 * @param {number} state uint32
 * @param {number} max целое > 0
 * @returns {{ value: number, state: number }}
 */
export function nextInt(state, max) {
  if (!Number.isInteger(max) || max <= 0) {
    throw new RangeError(`max must be a positive integer, got ${max}`);
  }
  const { value, state: nextState } = nextFloat(state);
  return { value: Math.floor(value * max), state: nextState };
}
