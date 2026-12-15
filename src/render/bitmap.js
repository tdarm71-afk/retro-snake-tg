// Монохромный кадр «LCD»: 1 байт на пиксель, 1 — пиксель горит, 0 — нет.
// Без DOM: кадр собирается чистыми функциями и тестируется в Node.

/**
 * @typedef {{ width: number, height: number, pixels: Uint8Array }} Bitmap
 */

/**
 * @param {number} width
 * @param {number} height
 * @returns {Bitmap}
 */
export function createBitmap(width, height) {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new RangeError(`bitmap size must be positive integers, got ${width}×${height}`);
  }
  return { width, height, pixels: new Uint8Array(width * height) };
}

/** Зажигает пиксель. Координаты за пределами кадра молча отбрасываются. */
export function setPixel(bitmap, x, y, on = true) {
  if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return;
  bitmap.pixels[y * bitmap.width + x] = on ? 1 : 0;
}

/** @returns {boolean} горит ли пиксель; за пределами кадра — false */
export function getPixel(bitmap, x, y) {
  if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return false;
  return bitmap.pixels[y * bitmap.width + x] === 1;
}

/** Заливает прямоугольник (обрезается по границам кадра). */
export function fillRect(bitmap, x, y, width, height, on = true) {
  for (let dy = 0; dy < height; dy += 1) {
    for (let dx = 0; dx < width; dx += 1) {
      setPixel(bitmap, x + dx, y + dy, on);
    }
  }
}

/** Рамка толщиной 1 пиксель по периметру прямоугольника. */
export function strokeRect(bitmap, x, y, width, height) {
  fillRect(bitmap, x, y, width, 1);
  fillRect(bitmap, x, y + height - 1, width, 1);
  fillRect(bitmap, x, y, 1, height);
  fillRect(bitmap, x + width - 1, y, 1, height);
}

/**
 * Рисует спрайт, заданный строками: '#' — горит, '.' — гасит, ' ' — не трогает.
 * @param {Bitmap} bitmap
 * @param {readonly string[]} rows
 */
export function drawSprite(bitmap, rows, x, y) {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx += 1) {
      const ch = row[dx];
      if (ch === '#') setPixel(bitmap, x + dx, y + dy, true);
      else if (ch === '.') setPixel(bitmap, x + dx, y + dy, false);
    }
  });
}
