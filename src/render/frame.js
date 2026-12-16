// Сборка кадра LCD из состояния игры. Чистые функции, без DOM:
// на вход состояние из src/game/snake.js, на выход монохромный Bitmap.
//
// Разметка кадра (для поля 20×12 — 83×58 пикселей):
//
//   y=0      пусто
//   y=1..5   счёт (слева) и уровень скорости (справа), шрифт 3×5
//   y=6      пусто
//   y=7      верхняя граница рамки поля
//   y=8      зазор
//   y=9..    клетки поля, 4×4 пикселя: спрайт 3×3 + 1 пиксель зазора
//
// Ширина кадра — максимум из ширины рамки поля и ширины HUD; если HUD
// шире, рамка поля центрируется по горизонтали.
//
// Зазор между клетками закрашивается «перемычкой», если соседние сегменты
// змейки идут друг за другом, — так змейка выглядит сплошной лентой.

import { MAX_SPEED_LEVEL } from '../game/snake.js';
import { createBitmap, drawSprite, fillRect, strokeRect } from './bitmap.js';
import { drawText, measureText } from './font.js';

/** Размер клетки поля в пикселях кадра. */
export const CELL_SIZE = 4;
/** Размер спрайта внутри клетки. Оставшийся пиксель — зазор. */
export const SPRITE_SIZE = 3;
/** Высота полосы HUD над рамкой поля. */
export const HUD_HEIGHT = 7;
/** Минимум цифр в счёте (дополняется нулями слева). */
export const SCORE_DIGITS = 4;
/** Отступ HUD от левого и правого края кадра. */
export const HUD_PADDING = 1;
/** Минимальный промежуток между счётом и уровнем. */
export const HUD_MIN_GAP = 4;

/** Голова: спрайт 3×3, «рот» смотрит по направлению движения. */
export const HEAD_SPRITES = Object.freeze({
  right: ['###', '##.', '###'],
  left: ['###', '.##', '###'],
  up: ['#.#', '###', '###'],
  down: ['###', '###', '#.#'],
});

export const BODY_SPRITE = Object.freeze(['###', '###', '###']);
export const FOOD_SPRITE = Object.freeze(['.#.', '###', '.#.']);

/**
 * Геометрия кадра для поля заданного размера.
 * @param {number} gameWidth ширина поля в клетках
 * @param {number} gameHeight высота поля в клетках
 */
export function getLayout(gameWidth, gameHeight) {
  // Рамка: граница 1 + зазор 1 + клетки (последний зазор клетки — отступ справа) + граница 1.
  const frameWidth = gameWidth * CELL_SIZE + 3;
  const frameHeight = gameHeight * CELL_SIZE + 3;

  const scoreDigits = getScoreDigits(gameWidth, gameHeight);
  const hudWidth = HUD_PADDING
    + measureText('0'.repeat(scoreDigits))
    + HUD_MIN_GAP
    + measureText(String(MAX_SPEED_LEVEL))
    + HUD_PADDING;

  const width = Math.max(frameWidth, hudWidth);
  const frameX = Math.floor((width - frameWidth) / 2);
  return {
    width,
    height: HUD_HEIGHT + frameHeight,
    frame: { x: frameX, y: HUD_HEIGHT, width: frameWidth, height: frameHeight },
    origin: { x: frameX + 2, y: HUD_HEIGHT + 2 },
    hud: { y: 1, scoreDigits },
  };
}

/**
 * Сколько цифр зарезервировать под счёт, чтобы он никогда не вылез за HUD.
 * Верхняя оценка счёта: каждая клетка поля съедена на максимальной скорости.
 */
export function getScoreDigits(gameWidth, gameHeight) {
  const maxScore = gameWidth * gameHeight * MAX_SPEED_LEVEL;
  return Math.max(SCORE_DIGITS, String(maxScore).length);
}

/**
 * Левый верхний пиксель спрайта клетки поля.
 * @returns {{ x: number, y: number }}
 */
export function cellToPixel(layout, cell) {
  return {
    x: layout.origin.x + cell.x * CELL_SIZE,
    y: layout.origin.y + cell.y * CELL_SIZE,
  };
}

/**
 * Собирает кадр по состоянию игры. Состояние не меняется.
 * @param {object} state состояние из createGame/step
 * @returns {import('./bitmap.js').Bitmap}
 */
export function composeFrame(state) {
  const layout = getLayout(state.width, state.height);
  const bitmap = createBitmap(layout.width, layout.height);

  drawHud(bitmap, layout, state);
  strokeRect(bitmap, layout.frame.x, layout.frame.y, layout.frame.width, layout.frame.height);

  if (state.food) {
    const p = cellToPixel(layout, state.food);
    drawSprite(bitmap, FOOD_SPRITE, p.x, p.y);
  }
  drawSnake(bitmap, layout, state.snake, state.direction);

  return bitmap;
}

function drawHud(bitmap, layout, state) {
  drawText(bitmap, String(state.score).padStart(layout.hud.scoreDigits, '0'), HUD_PADDING, layout.hud.y);
  const level = String(state.speedLevel);
  drawText(bitmap, level, layout.width - HUD_PADDING - measureText(level), layout.hud.y);
}

function drawSnake(bitmap, layout, snake, direction) {
  snake.forEach((cell, i) => {
    const p = cellToPixel(layout, cell);
    drawSprite(bitmap, i === 0 ? HEAD_SPRITES[direction] : BODY_SPRITE, p.x, p.y);
    if (i > 0) drawBridge(bitmap, layout, snake[i - 1], cell);
  });
}

/**
 * Закрашивает зазор между двумя соседними сегментами. Если сегменты
 * соседние только через край поля (wrap), перемычки нет: змейка
 * визуально «уходит» в одну стену и выходит из противоположной.
 */
function drawBridge(bitmap, layout, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return;

  if (dx !== 0) {
    const left = cellToPixel(layout, dx > 0 ? a : b);
    fillRect(bitmap, left.x + SPRITE_SIZE, left.y, 1, SPRITE_SIZE);
  } else {
    const top = cellToPixel(layout, dy > 0 ? a : b);
    fillRect(bitmap, top.x, top.y + SPRITE_SIZE, SPRITE_SIZE, 1);
  }
}
