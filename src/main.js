// Точка входа. На шаге 2 здесь — ВРЕМЕННЫЙ демо-режим для проверки
// отрисовки: змейка сама ползёт к еде. Настоящий игровой цикл с
// фиксированным шагом, управлением и экранами появится на шагах 3–4.

import { createGame, queueDirection, step, getTickMs, DIRECTIONS, STATUS } from './game/snake.js';
import { composeFrame, getLayout } from './render/frame.js';
import { createLcdRenderer, watchDevicePixelRatio } from './render/lcd.js';

const GAME_OPTIONS = { width: 20, height: 12, speedLevel: 5 };
const RESTART_DELAY_MS = 1200;

const canvas = document.getElementById('lcd');
const slot = document.getElementById('screen-slot');
const bezel = canvas.parentElement;

const layout = getLayout(GAME_OPTIONS.width, GAME_OPTIONS.height);
const renderer = createLcdRenderer(canvas, layout);

function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

let state = createGame({ seed: randomSeed(), ...GAME_OPTIONS });

function render() {
  renderer.draw(composeFrame(state));
}

function fitToSlot() {
  const padding = parseFloat(getComputedStyle(bezel).paddingLeft) || 0;
  const maxWidth = slot.clientWidth - padding * 2;
  const maxHeight = slot.clientHeight - padding * 2;
  renderer.resize(maxWidth, maxHeight, window.devicePixelRatio || 1);
  render();
}

// Демо-автопилот: из безопасных ходов выбирает ближайший к еде.
function autopilot(current) {
  const { food, width, height } = current;
  const options = Object.keys(DIRECTIONS)
    .map((direction) => ({ direction, next: step(queueDirection(current, direction)) }))
    .filter(({ next }) => next.status !== STATUS.OVER);
  if (options.length === 0 || !food) return current;

  const distance = ({ next }) => {
    const head = next.snake[0];
    const dx = Math.abs(head.x - food.x);
    const dy = Math.abs(head.y - food.y);
    return Math.min(dx, width - dx) + Math.min(dy, height - dy);
  };
  options.sort((a, b) => distance(a) - distance(b));
  return queueDirection(current, options[0].direction);
}

function demoTick() {
  if (state.status !== STATUS.PLAYING) return;
  state = step(autopilot(state));
  render();
  if (state.status !== STATUS.PLAYING) {
    setTimeout(() => {
      state = createGame({ seed: randomSeed(), ...GAME_OPTIONS });
      render();
    }, RESTART_DELAY_MS);
  }
}

// Размер области под экран.
new ResizeObserver(fitToSlot).observe(slot);
// Смена devicePixelRatio при том же CSS-размере (зум, другой монитор).
watchDevicePixelRatio(fitToSlot);
// Сдвиг области без изменения её размера (поворот, safe-area) сбивает
// выравнивание по физическим пикселям — переснимаем его.
window.addEventListener('resize', fitToSlot);
fitToSlot();
setInterval(demoTick, getTickMs(GAME_OPTIONS.speedLevel));
