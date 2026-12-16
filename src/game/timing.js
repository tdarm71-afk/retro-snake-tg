// Длинная остановка кадров сбрасывает накопленное время симуляции.
const MAX_FRAME_GAP_MS = 1000;

/** Возвращает число фиксированных шагов по времени очередного кадра. */
export function createTickClock(tickMs) {
  let lastTime = null;
  let remainder = 0;

  return (time) => {
    const elapsed = lastTime === null ? 0 : time - lastTime;
    lastTime = time;
    if (elapsed > MAX_FRAME_GAP_MS) {
      remainder = 0;
      return 0;
    }

    const accumulated = remainder + elapsed;
    const ticks = Math.floor(accumulated / tickMs);
    remainder = accumulated - ticks * tickMs;
    return ticks;
  };
}
