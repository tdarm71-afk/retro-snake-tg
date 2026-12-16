// Вывод монохромного кадра на <canvas> в стиле LCD.
// Единственный модуль отрисовки, который знает о DOM.
//
// Каждый пиксель кадра рисуется квадратом scale×scale физических пикселей
// экрана (scale — целое). Чтобы точки были одинаковой ширины и при дробном
// devicePixelRatio, буфер canvas должен совпадать с его размером на экране
// пиксель в пиксель:
//  - где есть ResizeObserver с device-pixel-content-box (Chromium, в том
//    числе Android WebView), буфер берётся ровно по размеру, который сообщил
//    браузер, а выравнивание по сетке браузер делает сам;
//  - иначе canvas сдвигается на долю CSS-пикселя так, чтобы его левый
//    верхний угол лёг на сетку физических пикселей.
//
// На крупных масштабах между точками остаётся зазор, выключенные точки
// чуть видны (как на настоящей матрице), а включённые отбрасывают тень.

export const DEFAULT_PALETTE = Object.freeze({
  background: '#b3c38e',
  ghost: 'rgba(34, 44, 24, 0.07)',
  shadow: 'rgba(34, 44, 24, 0.2)',
  ink: '#232c18',
});

/**
 * Геометрия точек для данного масштаба.
 * @param {number} scale физических пикселей на пиксель кадра (целое ≥ 1)
 */
export function getDotMetrics(scale) {
  const gap = scale >= 5 ? Math.max(1, Math.round(scale / 6)) : 0;
  const shadow = scale >= 4 ? Math.max(1, Math.round(scale / 6)) : 0;
  return { dot: scale - gap, gap, shadow };
}

const DEVICE_BOX_OPTIONS = Object.freeze({ box: 'device-pixel-content-box' });

function normalizeDpr(dpr) {
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/**
 * Наибольший целый масштаб, при котором кадр влезает в область.
 * @param {number} frameWidth ширина кадра в пикселях кадра
 * @param {number} frameHeight высота кадра
 * @param {number} maxWidth доступная ширина в CSS-пикселях
 * @param {number} maxHeight доступная высота в CSS-пикселях
 * @param {number} dpr window.devicePixelRatio (некорректный считается за 1)
 * @returns {number} целое ≥ 0; 0 — кадр не помещается даже в масштабе 1
 */
export function fitScale(frameWidth, frameHeight, maxWidth, maxHeight, dpr) {
  const ratio = normalizeDpr(dpr);
  const byWidth = Math.floor((maxWidth * ratio) / frameWidth);
  const byHeight = Math.floor((maxHeight * ratio) / frameHeight);
  const scale = Math.min(byWidth, byHeight);
  return Number.isFinite(scale) && scale >= 1 ? scale : 0;
}

/**
 * Сдвиг в CSS-пикселях, который переносит координату на ближайшую
 * границу физического пикселя.
 * @param {number} position координата в CSS-пикселях
 * @param {number} dpr
 * @returns {number} в диапазоне (−0.5/dpr, 0.5/dpr]
 */
export function pixelSnapOffset(position, dpr) {
  const ratio = normalizeDpr(dpr);
  const device = position * ratio;
  const offset = (Math.round(device) - device) / ratio;
  // Отсекаем шум плавающей точки, чтобы не ставить translate(1e-15px).
  return Math.abs(offset) < 1e-6 ? 0 : offset;
}

/**
 * Следит за сменой devicePixelRatio (зум, перенос окна на другой монитор).
 * Ни ResizeObserver, ни window.resize об этом надёжно не сообщают.
 * Медиа-запрос привязан к конкретному значению, поэтому после каждого
 * срабатывания переподписываемся на новое.
 * @param {() => void} onChange
 * @param {Window} [win]
 * @returns {() => void} отписка
 */
export function watchDevicePixelRatio(onChange, win = window) {
  let query = null;
  const handler = () => {
    subscribe();
    onChange();
  };
  function subscribe() {
    query?.removeEventListener('change', handler);
    query = win.matchMedia(`(resolution: ${win.devicePixelRatio}dppx)`);
    query.addEventListener('change', handler);
  }
  subscribe();
  return () => query?.removeEventListener('change', handler);
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ width: number, height: number }} frameSize размер кадра
 * @param {object} [options]
 * @param {typeof DEFAULT_PALETTE} [options.palette]
 * @param {() => HTMLCanvasElement} [options.createCanvas] фабрика холста для
 *   узора фона (подменяется в тестах)
 * @param {typeof ResizeObserver} [options.ResizeObserverImpl] для точного
 *   размера canvas в физических пикселях (подменяется в тестах)
 */
export function createLcdRenderer(canvas, frameSize, {
  palette = DEFAULT_PALETTE,
  createCanvas = () => document.createElement('canvas'),
  ResizeObserverImpl = globalThis.ResizeObserver,
} = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  /** 0 — кадр не помещается, canvas скрыт и не рисуется. */
  let scale = 0;
  let metrics = getDotMetrics(1);
  /** Цвет или CanvasPattern для фона; пересоздаётся только при смене масштаба. */
  let background = null;
  /** Последний нарисованный кадр — для перерисовки при смене размера буфера. */
  let lastBitmap = null;
  const deviceBox = observeDevicePixelBox();

  /**
   * CSS-размер вида 83·scale/dpr при дробном dpr не переводится в целое
   * число физических пикселей, и браузер чуть растягивает буфер — одна
   * колонка точек становится на пиксель шире. Где поддерживается
   * device-pixel-content-box, браузер сообщает точный размер canvas в
   * физических пикселях, и буфер делается ровно таким (лишний 1–2 пикселя —
   * поле цвета фона). В остальных браузерах буфер = кадр × scale.
   */
  function observeDevicePixelBox() {
    if (typeof ResizeObserverImpl !== 'function') return null;
    const observer = new ResizeObserverImpl((entries) => {
      const box = entries.at(-1)?.devicePixelContentBoxSize?.[0];
      if (box) adoptDeviceSize(box.inlineSize, box.blockSize);
    });
    try {
      observer.observe(canvas, DEVICE_BOX_OPTIONS);
      return observer;
    } catch {
      observer.disconnect();
      return null; // браузер не знает такой box
    }
  }

  /**
   * Запрашивает свежий замер. ResizeObserver сообщает только об ИЗМЕНЕНИИ
   * размера относительно прошлого отчёта, а resize() сбрасывает буфер к
   * кадр×scale. Если физический размер canvas вернулся к уже сообщённому
   * (окно сжали и восстановили, или масштаб сменился туда-обратно в одной
   * задаче), нового события не будет и буфер останется неточным.
   * Переподписка гарантирует первичное наблюдение после ближайшей раскладки.
   */
  function requestDeviceSize() {
    if (!deviceBox) return;
    deviceBox.unobserve(canvas);
    deviceBox.observe(canvas, DEVICE_BOX_OPTIONS);
  }

  function adoptDeviceSize(width, height) {
    if (scale === 0) return;
    const minWidth = frameSize.width * scale;
    const minHeight = frameSize.height * scale;
    // Принимаем только размеры «чуть больше кадра»: всё остальное —
    // устаревшее наблюдение для прошлого масштаба.
    if (width < minWidth || width > minWidth + 2 || height < minHeight || height > minHeight + 2) return;
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    if (lastBitmap) paint(lastBitmap);
  }

  /**
   * Фон с «выключенными» точками — узор из одной ячейки scale×scale,
   * а не полноразмерный буфер: памяти уходит на одну точку.
   */
  function buildBackground() {
    if (metrics.gap === 0) return palette.background;
    const tile = createCanvas();
    tile.width = scale;
    tile.height = scale;
    const tctx = tile.getContext('2d');
    tctx.fillStyle = palette.background;
    tctx.fillRect(0, 0, scale, scale);
    tctx.fillStyle = palette.ghost;
    tctx.fillRect(0, 0, metrics.dot, metrics.dot);
    return ctx.createPattern(tile, 'repeat');
  }

  function fillLitDots(bitmap, offset) {
    ctx.beginPath();
    for (let y = 0; y < bitmap.height; y += 1) {
      const row = y * bitmap.width;
      for (let x = 0; x < bitmap.width; x += 1) {
        if (bitmap.pixels[row + x] === 1) {
          ctx.rect(x * scale + offset, y * scale + offset, metrics.dot, metrics.dot);
        }
      }
    }
    ctx.fill();
  }

  /**
   * Сдвиг через position: relative + left/top, а не transform: translate —
   * трансформированный canvas растеризуется отдельно и может снова
   * «поплыть» на дробном dpr (найдено в ревью замером скриншота).
   * Относительное смещение не влияет на раскладку соседей.
   */
  function snapToDevicePixels(dpr) {
    canvas.style.left = '';
    canvas.style.top = '';
    const rect = canvas.getBoundingClientRect();
    const dx = pixelSnapOffset(rect.left, dpr);
    const dy = pixelSnapOffset(rect.top, dpr);
    canvas.style.position = 'relative';
    canvas.style.left = dx === 0 ? '' : `${dx}px`;
    canvas.style.top = dy === 0 ? '' : `${dy}px`;
  }

  function clearSnap() {
    canvas.style.position = '';
    canvas.style.left = '';
    canvas.style.top = '';
  }

  return {
    /** Текущий масштаб (0 — кадр не помещается, canvas убран из раскладки). */
    get scale() {
      return scale;
    },

    /**
     * Подгоняет canvas под доступную область и выравнивает по сетке
     * физических пикселей. Вызывать при любом изменении раскладки.
     * @returns {boolean} изменился ли масштаб (кадр нужно перерисовать)
     */
    resize(maxWidth, maxHeight, dpr) {
      const ratio = normalizeDpr(dpr);
      // С device-pixel-content-box CSS-размер берётся с запасом в полпикселя,
      // чтобы округлённый браузером размер был не меньше кадра (лишнее уйдёт
      // в поле фона). Запас учитывается и при выборе масштаба, иначе canvas
      // при точном попадании вылезет за доступную область.
      const slack = deviceBox ? 0.5 : 0;
      const nextScale = fitScale(
        frameSize.width,
        frameSize.height,
        maxWidth - slack / ratio,
        maxHeight - slack / ratio,
        ratio,
      );
      const changed = nextScale !== scale;

      if (nextScale === 0) {
        // display: none, а не visibility: hidden — скрытый canvas не должен
        // занимать место прежнего размера в раскладке.
        scale = 0;
        background = null;
        canvas.style.display = 'none';
        return changed;
      }

      canvas.style.display = '';
      canvas.style.width = `${(frameSize.width * nextScale + slack) / ratio}px`;
      canvas.style.height = `${(frameSize.height * nextScale + slack) / ratio}px`;
      if (changed) {
        scale = nextScale;
        metrics = getDotMetrics(scale);
        canvas.width = frameSize.width * scale;
        canvas.height = frameSize.height * scale;
        background = buildBackground();
        requestDeviceSize();
      }
      // С device-pixel-content-box браузер сам выравнивает canvas по
      // физическим пикселям, и дополнительный сдвиг только мешает
      // (проверено замерами скриншотов в Edge при dpr 1.25–3).
      // Без него — выравниваем вручную.
      if (deviceBox) clearSnap();
      else snapToDevicePixels(ratio);
      return changed;
    },

    /** @param {import('./bitmap.js').Bitmap} bitmap */
    draw(bitmap) {
      if (bitmap.width !== frameSize.width || bitmap.height !== frameSize.height) {
        throw new RangeError(
          `bitmap ${bitmap.width}×${bitmap.height} does not match ` +
          `renderer ${frameSize.width}×${frameSize.height}`,
        );
      }
      lastBitmap = bitmap;
      if (scale === 0) return; // не помещается или resize ещё не вызывался
      paint(bitmap);
    },

    /** Отключает наблюдение за размером canvas. */
    destroy() {
      deviceBox?.disconnect();
    },
  };

  function paint(bitmap) {
    // Если буфер больше кадра (см. observeDevicePixelBox), кадр центрируется.
    // Сдвиг через transform: узор фона тоже сдвигается и совпадает с точками.
    const ox = Math.floor((canvas.width - frameSize.width * scale) / 2);
    const oy = Math.floor((canvas.height - frameSize.height * scale) / 2);
    ctx.setTransform(1, 0, 0, 1, ox, oy);
    ctx.fillStyle = background;
    ctx.fillRect(-ox, -oy, canvas.width, canvas.height);
    if (metrics.shadow > 0) {
      ctx.fillStyle = palette.shadow;
      fillLitDots(bitmap, metrics.shadow);
    }
    ctx.fillStyle = palette.ink;
    fillLitDots(bitmap, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}
