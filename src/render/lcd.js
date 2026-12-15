// Вывод монохромного кадра на <canvas> в стиле LCD.
// Единственный модуль отрисовки, который знает о DOM.
//
// Каждый пиксель кадра рисуется квадратом scale×scale «физических»
// пикселей экрана (scale — целое, поэтому картинка всегда чёткая).
// На крупных масштабах между точками остаётся зазор, выключенные точки
// чуть видны (как на настоящей матрице), а включённые отбрасывают тень.

export const DEFAULT_PALETTE = Object.freeze({
  background: '#b3c38e',
  ghost: 'rgba(34, 44, 24, 0.07)',
  shadow: 'rgba(34, 44, 24, 0.2)',
  ink: '#232c18',
});

/**
 * Геометрия точек для данного масштаба. Вынесена отдельно, чтобы её
 * можно было проверить без canvas.
 * @param {number} scale физических пикселей на пиксель кадра (целое ≥ 1)
 */
export function getDotMetrics(scale) {
  const gap = scale >= 5 ? Math.max(1, Math.round(scale / 6)) : 0;
  const shadow = scale >= 4 ? Math.max(1, Math.round(scale / 6)) : 0;
  return { dot: scale - gap, gap, shadow };
}

/**
 * Наибольший целый масштаб, при котором кадр влезает в область.
 * @param {number} frameWidth ширина кадра в пикселях кадра
 * @param {number} frameHeight высота кадра
 * @param {number} maxWidth доступная ширина в CSS-пикселях
 * @param {number} maxHeight доступная высота в CSS-пикселях
 * @param {number} dpr window.devicePixelRatio
 * @returns {number} целое ≥ 1
 */
export function fitScale(frameWidth, frameHeight, maxWidth, maxHeight, dpr) {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const byWidth = Math.floor((maxWidth * ratio) / frameWidth);
  const byHeight = Math.floor((maxHeight * ratio) / frameHeight);
  return Math.max(1, Math.min(byWidth, byHeight));
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ width: number, height: number }} frameSize размер кадра
 * @param {typeof DEFAULT_PALETTE} [palette]
 */
export function createLcdRenderer(canvas, frameSize, palette = DEFAULT_PALETTE) {
  const ctx = canvas.getContext('2d', { alpha: false });
  let scale = 0;
  let metrics = getDotMetrics(1);
  /** Слой с фоном и «выключенными» точками: меняется только при resize. */
  let backdrop = null;

  function buildBackdrop() {
    const layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    const lctx = layer.getContext('2d');
    lctx.fillStyle = palette.background;
    lctx.fillRect(0, 0, layer.width, layer.height);
    if (metrics.gap > 0) {
      lctx.fillStyle = palette.ghost;
      lctx.beginPath();
      for (let y = 0; y < frameSize.height; y += 1) {
        for (let x = 0; x < frameSize.width; x += 1) {
          lctx.rect(x * scale, y * scale, metrics.dot, metrics.dot);
        }
      }
      lctx.fill();
    }
    return layer;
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

  return {
    /**
     * Подгоняет canvas под доступную область.
     * @returns {boolean} изменился ли масштаб (нужно перерисовать кадр)
     */
    resize(maxWidth, maxHeight, dpr) {
      const nextScale = fitScale(frameSize.width, frameSize.height, maxWidth, maxHeight, dpr);
      const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
      canvas.style.width = `${(frameSize.width * nextScale) / ratio}px`;
      canvas.style.height = `${(frameSize.height * nextScale) / ratio}px`;
      if (nextScale === scale) return false;

      scale = nextScale;
      metrics = getDotMetrics(scale);
      canvas.width = frameSize.width * scale;
      canvas.height = frameSize.height * scale;
      backdrop = buildBackdrop();
      return true;
    },

    /** @param {import('./bitmap.js').Bitmap} bitmap */
    draw(bitmap) {
      if (bitmap.width !== frameSize.width || bitmap.height !== frameSize.height) {
        throw new RangeError(
          `bitmap ${bitmap.width}×${bitmap.height} does not match ` +
          `renderer ${frameSize.width}×${frameSize.height}`,
        );
      }
      if (!backdrop) return; // resize ещё не вызывался
      ctx.drawImage(backdrop, 0, 0);
      if (metrics.shadow > 0) {
        ctx.fillStyle = palette.shadow;
        fillLitDots(bitmap, metrics.shadow);
      }
      ctx.fillStyle = palette.ink;
      fillLitDots(bitmap, 0);
    },
  };
}
