// «Экран» на странице: связывает LCD-рендерер с раскладкой.
// Подгоняет canvas под область, следит за её размером и devicePixelRatio,
// прячет корпус, если кадр не помещается. Игровой цикл (шаг 4) работает
// только с draw(bitmap) и ничего не знает о DOM-раскладке.

import { createLcdRenderer, watchDevicePixelRatio } from './lcd.js';

/**
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas
 * @param {HTMLElement} options.slot область, в которую вписывается экран
 *   (без собственных padding/border и без transform у неё и предков:
 *   берётся её getBoundingClientRect, то есть внешний размер на экране)
 * @param {HTMLElement} options.bezel корпус вокруг canvas (его padding
 *   вычитается из области; при масштабе 0 корпус скрывается)
 * @param {{ width: number, height: number }} options.frameSize размер кадра
 * @param {Window} [options.win]
 * @param {typeof createLcdRenderer} [options.createRenderer]
 * @param {typeof ResizeObserver} [options.ResizeObserverImpl]
 */
export function createScreen({
  canvas,
  slot,
  bezel,
  frameSize,
  win = window,
  createRenderer = createLcdRenderer,
  ResizeObserverImpl = globalThis.ResizeObserver,
}) {
  const renderer = createRenderer(canvas, frameSize);
  /** dpr, под который сейчас рассчитан canvas. */
  let appliedDpr = null;
  let lastBitmap = null;
  /** После destroy() экран ничего не делает: ни раскладки, ни подписок. */
  let destroyed = false;

  function currentDpr() {
    const dpr = win.devicePixelRatio;
    return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  }

  function fit() {
    if (destroyed) return;
    const dpr = currentDpr();
    appliedDpr = dpr;
    const style = win.getComputedStyle(bezel);
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    // Дробный размер области: clientWidth/clientHeight округляют до целых
    // CSS-пикселей и могут переоценить место (205.75 → 206).
    const area = slot.getBoundingClientRect();

    // Корпус показываем до resize: запасной путь выравнивания по пикселям
    // читает положение canvas, а у скрытого элемента его нет.
    bezel.hidden = false;
    renderer.resize(area.width - padX, area.height - padY, dpr);
    // Кадр не помещается — убираем корпус целиком, а не оставляем пустую
    // рамку, которая может вылезти за область.
    bezel.hidden = renderer.scale === 0;
    if (lastBitmap) renderer.draw(lastBitmap);
  }

  const resizeObserver = typeof ResizeObserverImpl === 'function'
    ? new ResizeObserverImpl(() => fit())
    : null;
  resizeObserver?.observe(slot);
  // Смена dpr при том же CSS-размере (зум, другой монитор).
  const stopDprWatch = watchDevicePixelRatio(fit, win);
  // Сдвиг области без изменения её размера (поворот, safe-area).
  win.addEventListener('resize', fit);
  fit();

  return {
    /**
     * Рисует кадр. Перед отрисовкой сверяет dpr: событие смены dpr приходит
     * не всегда (например, при эмуляции устройства в DevTools).
     * @param {import('./bitmap.js').Bitmap} bitmap
     */
    draw(bitmap) {
      if (destroyed) return;
      lastBitmap = bitmap;
      if (currentDpr() !== appliedDpr) {
        fit(); // fit сам перерисует lastBitmap
        return;
      }
      renderer.draw(bitmap);
    },

    /** Текущий масштаб кадра (0 — не помещается, экран скрыт). */
    get scale() {
      return renderer.scale;
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      lastBitmap = null;
      resizeObserver?.disconnect();
      stopDprWatch();
      win.removeEventListener('resize', fit);
      renderer.destroy?.();
    },
  };
}
