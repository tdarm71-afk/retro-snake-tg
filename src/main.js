// Точка входа. До шага 4 здесь — ВРЕМЕННЫЙ демо-режим: змейка сама ползёт
// к еде, пока игрок ничего не нажал; с первого нажатия (клавиша, свайп,
// крестовина) управляет игрок. После Game Over — снова автопилот.
// Настоящий игровой цикл с фиксированным шагом и экранами — на шаге 4.

import { createGame, queueDirection, step, getTickMs, DIRECTIONS, STATUS } from './game/snake.js';
import { composeFrame, getLayout } from './render/frame.js';
import { createScreen } from './render/screen.js';
import { bindKeyboard } from './input/keyboard.js';
import { bindSwipe } from './input/swipe.js';
import { bindDpad } from './input/dpad.js';

const GAME_OPTIONS = { width: 20, height: 12, speedLevel: 5 };
const RESTART_DELAY_MS = 1200;

const canvas = document.getElementById('lcd');
const lcdScreen = createScreen({
  canvas,
  slot: document.getElementById('screen-slot'),
  bezel: canvas.parentElement,
  frameSize: getLayout(GAME_OPTIONS.width, GAME_OPTIONS.height),
});

function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

let state = createGame({ seed: randomSeed(), ...GAME_OPTIONS });
/** Игрок взял управление — автопилот молчит до следующей игры. */
let manual = false;

/** @returns {boolean} совпадает ли команда с последним запланированным направлением */
function onDirection(direction) {
  manual = true;
  state = queueDirection(state, direction);
  const plannedDirection = state.directionQueue.at(-1) ?? state.direction;
  return state.status === STATUS.PLAYING && direction === plannedDirection;
}

bindKeyboard(window, onDirection);
bindSwipe(document.querySelector('.device'), onDirection);
bindDpad(document.getElementById('dpad'), onDirection);

function render() {
  lcdScreen.draw(composeFrame(state));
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
  state = step(manual ? state : autopilot(state));
  render();
  if (state.status !== STATUS.PLAYING) {
    setTimeout(() => {
      state = createGame({ seed: randomSeed(), ...GAME_OPTIONS });
      manual = false;
      render();
    }, RESTART_DELAY_MS);
  }
}

render();
setInterval(demoTick, getTickMs(GAME_OPTIONS.speedLevel));
