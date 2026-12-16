import { createGame, queueDirection, step, getTickMs, STATUS } from './game/snake.js';
import { createTickClock } from './game/timing.js';
import { composeFrame, getLayout } from './render/frame.js';
import { createScreen } from './render/screen.js';
import { bindKeyboard } from './input/keyboard.js';
import { bindSwipe } from './input/swipe.js';
import { bindDpad } from './input/dpad.js';
import { createRecordStore } from './platform/records.js';
import { createTelegramPlatform } from './platform/telegram.js';
import { createGameAudio } from './platform/audio.js';

const BOARD = { width: 20, height: 12 };
const VIEW = { MENU: 'menu', PLAYING: 'playing', PAUSED: 'paused', RESULT: 'result' };

const device = document.querySelector('.device');
const canvas = document.getElementById('lcd');
const speedSelect = document.getElementById('speed-level');
const soundToggle = document.getElementById('sound-enabled');
const dpad = document.getElementById('dpad');
const dpadButtons = dpad.querySelectorAll('button');
const startButton = document.getElementById('start-game');
const pauseButton = document.getElementById('pause-game');
const resumeButton = document.getElementById('resume-game');
const restartButton = document.getElementById('restart-game');
const resultTitle = document.getElementById('result-title');
const resultScore = document.getElementById('result-score');
const panels = {
  [VIEW.MENU]: document.getElementById('menu-panel'),
  [VIEW.PAUSED]: document.getElementById('pause-panel'),
  [VIEW.RESULT]: document.getElementById('result-panel'),
};

const lcdScreen = createScreen({
  canvas,
  slot: document.getElementById('screen-slot'),
  bezel: canvas.parentElement,
  frameSize: getLayout(BOARD.width, BOARD.height),
});

function newGame() {
  const [seed] = crypto.getRandomValues(new Uint32Array(1));
  return createGame({ ...BOARD, seed, speedLevel: Number(speedSelect.value) });
}

let state = newGame();
let view = VIEW.MENU;
let ticksAt;
let frameId = null;
let unbindKeyboard;
let unbindSwipe;

let storage;
try { storage = window.localStorage; }
catch { /* В приватном режиме игра может работать без хранилища. */ }

const audio = createGameAudio({ storage });
soundToggle.checked = audio.enabled;
soundToggle.addEventListener('change', () => audio.setEnabled(soundToggle.checked));

const bestScoreLabels = device.querySelectorAll('[data-best-score]');
const records = createRecordStore({
  storage,
  onChange(best) {
    for (const label of bestScoreLabels) label.textContent = `Рекорд: ${best}`;
  },
});

const telegram = createTelegramPlatform({
  onBack() {
    if (view === VIEW.PLAYING) pauseGame();
    else if (view !== VIEW.MENU) showMenu();
  },
  onInactive: pauseGame,
  onStorage: records.useTelegram,
});

function render() {
  lcdScreen.draw(composeFrame(state));
}

function showView(next, focus) {
  view = next;
  for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== view;
  for (const button of dpadButtons) button.disabled = view !== VIEW.PLAYING;
  telegram.setScreen({ playing: view === VIEW.PLAYING, canGoBack: view !== VIEW.MENU });
  focus?.focus({ preventScroll: true });
}

/** @returns {boolean} совпадает ли команда с последним запланированным направлением */
function onDirection(direction) {
  if (view !== VIEW.PLAYING) return false;
  state = queueDirection(state, direction);
  const plannedDirection = state.directionQueue.at(-1) ?? state.direction;
  return direction === plannedDirection;
}

function stopLoop() {
  if (frameId !== null) cancelAnimationFrame(frameId);
  frameId = null;
  unbindKeyboard?.();
  unbindSwipe?.();
  unbindKeyboard = undefined;
  unbindSwipe = undefined;
}

function pauseGame() {
  if (view !== VIEW.PLAYING) return;
  stopLoop();
  showView(VIEW.PAUSED, resumeButton);
}

function showResult() {
  stopLoop();
  const cue = state.status === STATUS.WON ? 'success' : 'error';
  telegram.feedback(cue);
  audio.play(cue);
  resultTitle.textContent = state.status === STATUS.WON ? 'Победа' : 'Конец игры';
  resultScore.textContent = `Счёт: ${state.score}`;
  showView(VIEW.RESULT, restartButton);
}

function frame(time) {
  frameId = null;
  if (document.hidden) {
    pauseGame();
    return;
  }

  const ticks = ticksAt(time);
  const scoreBefore = state.score;
  for (let i = 0; i < ticks && state.status === STATUS.PLAYING; i += 1) {
    state = step(state);
  }
  if (state.score > scoreBefore) {
    records.record(state.score);
    telegram.feedback('food');
    if (state.status === STATUS.PLAYING) audio.play('food');
  }
  if (ticks > 0) render();
  if (state.status !== STATUS.PLAYING) {
    showResult();
    return;
  }
  frameId = requestAnimationFrame(frame);
}

function resumeGame() {
  if (view === VIEW.PLAYING || document.hidden) return;
  audio.unlock();
  showView(VIEW.PLAYING, canvas);
  ticksAt = createTickClock(getTickMs(state.speedLevel));
  unbindKeyboard = bindKeyboard(window, onDirection);
  unbindSwipe = bindSwipe(device, onDirection);
  frameId = requestAnimationFrame(frame);
}

function startGame() {
  state = newGame();
  render();
  resumeGame();
}

function showMenu() {
  state = newGame();
  render();
  showView(VIEW.MENU, startButton);
}

bindDpad(dpad, onDirection);
startButton.addEventListener('click', startGame);
restartButton.addEventListener('click', startGame);
pauseButton.addEventListener('click', pauseGame);
resumeButton.addEventListener('click', resumeGame);
for (const button of device.querySelectorAll('[data-action="menu"]')) {
  button.addEventListener('click', showMenu);
}

speedSelect.addEventListener('change', () => {
  state = newGame();
  render();
});
window.addEventListener('keydown', (event) => {
  // После смены экрана фокус переходит на кнопку следующего действия.
  // Удержание Enter должно активировать только ту кнопку, с которой началось.
  if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLButtonElement) {
    event.preventDefault();
    return;
  }
  if (event.code !== 'Escape' && event.code !== 'KeyP') return;
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
  if (view === VIEW.PLAYING) {
    event.preventDefault();
    pauseGame();
  } else if (view === VIEW.PAUSED) {
    event.preventDefault();
    resumeGame();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseGame();
});
window.addEventListener('pagehide', pauseGame);

render();
showView(VIEW.MENU);
