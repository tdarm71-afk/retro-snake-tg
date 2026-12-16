// Пиксельный шрифт 3×5 для HUD. Пока только цифры — буквы появятся
// вместе с экранами меню (шаг 4).

import { drawSprite } from './bitmap.js';

export const GLYPH_WIDTH = 3;
export const GLYPH_HEIGHT = 5;
export const GLYPH_SPACING = 1;

/** '#' — пиксель горит, '.' — гаснет (фон под глифом очищается). */
export const GLYPHS = Object.freeze({
  0: ['###', '#.#', '#.#', '#.#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['###', '..#', '###', '#..', '###'],
  3: ['###', '..#', '.##', '..#', '###'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '###', '..#', '###'],
  6: ['###', '#..', '###', '#.#', '###'],
  7: ['###', '..#', '.#.', '.#.', '.#.'],
  8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '###'],
});

/** Ширина строки в пикселях. */
export function measureText(text) {
  if (text.length === 0) return 0;
  return text.length * (GLYPH_WIDTH + GLYPH_SPACING) - GLYPH_SPACING;
}

/**
 * Рисует строку, левый верхний угол — (x, y).
 * @throws {RangeError} если в строке есть символ без глифа
 */
export function drawText(bitmap, text, x, y) {
  [...text].forEach((ch, i) => {
    const glyph = Object.hasOwn(GLYPHS, ch) ? GLYPHS[ch] : null;
    if (!glyph) throw new RangeError(`no glyph for character ${JSON.stringify(ch)}`);
    drawSprite(bitmap, glyph, x + i * (GLYPH_WIDTH + GLYPH_SPACING), y);
  });
}
