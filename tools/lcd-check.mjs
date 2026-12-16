#!/usr/bin/env node
// Проверка LCD-экрана в настоящем браузере (Chromium: Edge/Chrome) через
// Chrome DevTools Protocol. Без зависимостей: Node 22+ (встроенный WebSocket)
// и Python 3 для tools/measure_dots.py.
//
// Использование:
//   python -m http.server 8000          # в корне репозитория, отдельно
//   node tools/lcd-check.mjs [--url http://127.0.0.1:8000/] [--browser путь] [--smoke]
//   (--smoke — одна проверка вместо полного прогона, ~5 мин)
//
// Сценарии повторяют найденные в ревью PR #2 случаи: дробный dpr, сжатие и
// восстановление окна, смена одного dpr без события, слишком маленькая
// область, точное попадание, запасной путь без device-pixel-content-box.
// Запущенная игра замораживается: зерно фиксировано, тиков нет.
// Поэтому кадр известен заранее (начальное состояние игры), и заодно
// проверяется, что после изменения размера кадр перерисован без помощи
// следующего тика.
//
// Для каждого шага проверяется:
//   visible  — экран виден или скрыт ровно так, как ожидает сценарий;
//              скрытый корпус не занимает места;
//   buffer   — ширина и высота буфера соответствуют одному масштабу кадра
//              (с запасом до 2 пикселей) и совпадают с размером canvas в
//              физических пикселях;
//   content  — каждый пиксель буфера совпадает с эталоном: точки
//              эталонного кадра (рамка, HUD, змейка, еда) — «чернила»,
//              всё остальное — нет;
//   bezel    — корпус не выходит за область экрана;
//   dots     — все точки кадра на скриншоте одной ширины и на одной сетке
//              (при масштабе < 5 точки без зазора — тогда проверяется лишь,
//              что на скриншоте вообще есть «чернила»); у скрытого экрана
//              на снимке не должно быть ни одного пикселя «чернил».
// В конце — самопроверка: инструмент портит страницу (прячет корпус,
// заливает canvas фоном, оставляет одну полосу рамки, стирает одну точку,
// рисует «чернила» на месте скрытого экрана) и убеждается, что проверка
// это замечает.
// Ctrl+C (а также SIGTERM, SIGBREAK, закрытие консоли) закрывает браузер
// и удаляет временные каталоги перед выходом.
// Код выхода 1, если хоть одна проверка не прошла; 130 — если прервано.
//
// Важно: настоящий devicePixelRatio задаётся только флагом
// --force-device-scale-factor при запуске браузера, поэтому на каждый dpr —
// отдельный запуск. Emulation.setDeviceMetricsOverride с deviceScaleFactor
// — это эмуляция: device-pixel-content-box тогда приходит в CSS-пикселях,
// а скриншот масштабируется. Эмуляция используется только в сценарии
// «смена одного dpr без события», где проверяется лишь размер буфера.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith('--')) pairs.push([arg.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);
const url = args.url ?? 'http://127.0.0.1:8000/';
const SETTLE_MS = 600;
/** Размер кадра для поля 20×12 (см. getLayout в src/render/frame.js). */
const FRAME_WIDTH = 83;
const FRAME_HEIGHT = 58;
/** Строка кадра с верхней границей рамки поля (= HUD_HEIGHT). */
const FRAME_TOP_ROW = 7;
/** Ниже этого масштаба между точками нет зазора и measure_dots неприменим. */
const MIN_MEASURABLE_SCALE = 5;
/** Буфер может быть больше кадра на 1–2 пикселя (см. adoptDeviceSize в lcd.js). */
const MAX_BUFFER_EXTRA = 2;
/** Зерно и параметры начальной игры (как поле и скорость меню). */
const START_SEED = 20261216;
const START_OPTIONS = { width: 20, height: 12, speedLevel: 5 };

// ——— Очистка при прерывании ———
// В Windows по Ctrl+C процесс завершается до блоков finally, поэтому всё,
// что нужно убрать (браузеры, временные каталоги), регистрируется здесь,
// а обработчик сигналов вызывает очистку сам. Обработчики ставятся до
// создания первого временного ресурса.

/** Очистки незавершённых ресурсов: () => Promise<void>. */
const cleanups = new Set();
let interrupted = false;

function onInterrupt(signal) {
  if (interrupted) return;
  interrupted = true;
  console.log(`\nПрервано (${signal}): закрываю браузер и удаляю временные каталоги…`);
  Promise.allSettled([...cleanups].map((cleanup) => cleanup()))
    .finally(() => process.exit(130));
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(signal, onInterrupt);

/** Временный каталог; удаление с повторами — файлы могут быть ещё заняты. */
function makeTempDir(prefix) {
  if (interrupted) throw new Error('прервано');
  return mkdtempSync(join(tmpdir(), prefix));
}

async function removeDir(dir) {
  for (let i = 0; i < 20; i += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(100);
    }
  }
}

function findBrowser() {
  const candidates = [
    args.browser,
    process.env.BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error('Chromium-браузер не найден: укажите --browser путь');
  return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch(dpr) {
  const browserPath = findBrowser();
  const profile = makeTempDir('lcd-check-');
  const proc = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--remote-debugging-port=0',
    `--force-device-scale-factor=${dpr}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) resolve();
    else proc.once('exit', resolve);
  });
  const isRunning = () => proc.exitCode === null && proc.signalCode === null;

  let ws = null;
  let nextId = 1;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  let closing = null;
  /** Закрывает браузер и удаляет профиль. Повторный вызов ждёт первый. */
  const close = () => {
    closing ??= (async () => {
      // proc.kill() в Windows завершает только главный процесс, а дочерние
      // процессы браузера остаются висеть. Поэтому: штатное закрытие через
      // CDP, а если браузер не вышел — принудительно всё дерево процессов.
      if (ws?.readyState === WebSocket.OPEN) {
        try {
          await Promise.race([send('Browser.close'), sleep(2000)]);
        } catch {
          // соединение могло закрыться раньше ответа — это нормально
        }
      }
      ws?.close();
      await Promise.race([exited, sleep(3000)]);
      if (isRunning()) {
        try {
          if (process.platform === 'win32') {
            execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
          } else {
            proc.kill('SIGKILL');
          }
        } catch {
          // процесс уже завершился
        }
        await Promise.race([exited, sleep(2000)]);
      }
      // Профиль может быть ещё занят процессом браузера — удаляем с повторами.
      await removeDir(profile);
      cleanups.delete(close);
    })();
    return closing;
  };
  // Регистрируем сразу после запуска: прерывание во время ожидания порта
  // тоже должно закрыть браузер и удалить профиль.
  cleanups.add(close);

  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i += 1) await sleep(100);
    if (!existsSync(portFile)) throw new Error('браузер не открыл порт отладки');
    const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();

    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message}`));
        else resolve(msg.result);
      }
    };
  } catch (error) {
    await close();
    throw error;
  }
  return { send, close };
}

// Состояние страницы. Сначала (синхронно, до любых await) выполняется
// tamper — порча страницы для самопроверки — и снимается содержимое
// буфера. Затем оно сравнивается с эталоном: кадр начального состояния
// замороженной игры, собранный теми же чистыми функциями (они покрыты
// юнит-тестами), с геометрией точек из getDotMetrics. Пиксель эталона —
// «чернила», если он внутри точки включённого пикселя кадра; всё
// остальное (фон, «призраки», тени, поля буфера) — не «чернила».
// Ещё снимаются точный размер canvas в физических пикселях (тот же
// device-pixel-content-box, что видит рендерер) и прямоугольники.
const probe = (tamper = '') => `(async () => {
  ${tamper}
  const canvas = document.getElementById('lcd');
  const bezel = canvas.parentElement;
  const slot = document.getElementById('screen-slot');
  const hidden = getComputedStyle(canvas).display === 'none' || bezel.hidden;
  const w = canvas.width;
  const h = canvas.height;
  const data = hidden || w === 0 || h === 0
    ? null
    : canvas.getContext('2d').getImageData(0, 0, w, h).data;

  let content = null;
  if (data) {
    const load = (path) => import(new URL(path, location.href).href);
    const [{ createGame }, { composeFrame }, { getDotMetrics }] = await Promise.all([
      load('src/game/snake.js'), load('src/render/frame.js'), load('src/render/lcd.js'),
    ]);
    const frame = composeFrame(createGame({ seed: ${START_SEED}, ...${JSON.stringify(START_OPTIONS)} }));
    const s = Math.floor(w / frame.width);
    if (s < 1 || h < frame.height * s || h > frame.height * s + ${MAX_BUFFER_EXTRA}) {
      content = { error: 'высота буфера ' + h + ' не соответствует масштабу ' + s + ' по ширине ' + w };
    } else {
      const { dot } = getDotMetrics(s);
      const ox = Math.floor((w - frame.width * s) / 2);
      const oy = Math.floor((h - frame.height * s) / 2);
      let mismatches = 0;
      let missing = 0;
      let first = null;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const fx = Math.floor((x - ox) / s);
          const fy = Math.floor((y - oy) / s);
          const inFrame = x >= ox && y >= oy && fx < frame.width && fy < frame.height;
          const want = inFrame
            && frame.pixels[fy * frame.width + fx] === 1
            && x - ox - fx * s < dot
            && y - oy - fy * s < dot;
          const i = (y * w + x) * 4;
          const got = data[i] < 70 && data[i + 1] - data[i + 2] > 12;
          if (got !== want) {
            mismatches += 1;
            if (want) missing += 1;
            first ??= { x, y, want };
          }
        }
      }
      content = { scale: s, mismatches, missing, first, frameDots: frame.pixels.reduce((a, b) => a + b, 0) };
    }
  }

  const deviceBox = hidden ? null : await new Promise((resolve) => {
    let ro;
    try {
      ro = new ResizeObserver((entries) => {
        ro.disconnect();
        const box = entries[0].devicePixelContentBoxSize?.[0];
        resolve(box ? [box.inlineSize, box.blockSize] : null);
      });
      ro.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      resolve(null);
    }
  });
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom];
  };
  return JSON.stringify({
    dpr: devicePixelRatio,
    buffer: [canvas.width, canvas.height],
    deviceBox,
    hidden,
    content,
    bezel: rect(bezel),
    slot: rect(slot),
  });
})()`;

// Экран подогнан: загрузка завершена и буфер canvas уже не 300×150 по
// умолчанию (или экран скрыт, потому что кадр не помещается).
const READY = `(() => {
  const canvas = document.getElementById('lcd');
  if (document.readyState !== 'complete' || !canvas) return false;
  if (getComputedStyle(canvas).display === 'none') return true;
  return !(canvas.width === 300 && canvas.height === 150);
})()`;

// Запасной путь: браузер «не поддерживает» device-pixel-content-box.
const NO_DEVICE_BOX = `(() => {
  const observe = ResizeObserver.prototype.observe;
  ResizeObserver.prototype.observe = function (target, options) {
    if (options && options.box === 'device-pixel-content-box') throw new TypeError('unsupported');
    return observe.call(this, target, options);
  };
})();`;

// Игра замораживается до загрузки страницы: фиксированное зерно и ни одного
// тика. Кадр на экране — всегда начальное состояние игры с START_SEED.
const FREEZE_GAME = `(() => {
  crypto.getRandomValues = (array) => array.fill(${START_SEED});
  window.requestAnimationFrame = () => 0;
})();`;

// Порча страницы для самопроверки инструмента. Игра заморожена, поэтому
// испорченный кадр сам не перерисуется — после порчи страница
// перезагружается.
const TAMPER_HIDE_BEZEL = `document.getElementById('lcd').parentElement.hidden = true;`;
/** Общая часть: canvas, масштаб, смещение кадра и заливка фоном. */
const TAMPER_PRELUDE = `
  const c = document.getElementById('lcd');
  const x = c.getContext('2d');
  const s = Math.floor(c.width / ${FRAME_WIDTH});
  const ox = Math.floor((c.width - ${FRAME_WIDTH} * s) / 2);
  const oy = Math.floor((c.height - ${FRAME_HEIGHT} * s) / 2);
  const dot = s >= 5 ? s - Math.max(1, Math.round(s / 6)) : s;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.fillStyle = '#b3c38e';`;
const TAMPER_BLANK_CANVAS = `{${TAMPER_PRELUDE}
  x.fillRect(0, 0, c.width, c.height);
}`;
/** Остаётся только верхняя граница рамки — точками, как настоящая. */
const TAMPER_TOP_ROW_ONLY = `{${TAMPER_PRELUDE}
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#232c18';
  for (let i = 0; i < ${FRAME_WIDTH}; i += 1) x.fillRect(ox + i * s, oy + ${FRAME_TOP_ROW} * s, dot, dot);
}`;
/** Стёрта одна точка: правый нижний угол рамки. */
const TAMPER_ERASE_ONE_DOT = `{${TAMPER_PRELUDE}
  x.fillRect(ox + ${FRAME_WIDTH - 1} * s, oy + ${FRAME_HEIGHT - 1} * s, s, s);
}`;
/** Квадрат 2×2 цвета «чернил» посреди области скрытого экрана. */
const TAMPER_INK_IN_SLOT = `{
  const r = document.getElementById('screen-slot').getBoundingClientRect();
  const d = document.createElement('div');
  d.style.cssText = 'position: fixed; z-index: 9; width: 2px; height: 2px; background: #232c18;'
    + 'left: ' + Math.round(r.left + r.width / 2) + 'px; top: ' + Math.round(r.top + r.height / 2 - 1) + 'px';
  document.body.append(d);
}`;

/** Код завершения процесса, убитого по Ctrl+C в Windows (STATUS_CONTROL_C_EXIT). */
const CONTROL_C_EXIT = 0xC000013A;

async function runPython(file, extra = []) {
  try {
    return execFileSync('python', [join(here, 'measure_dots.py'), ...extra, file], {
      encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    }).trim();
  } catch (error) {
    // Python убит прерыванием: даём обработчику сигнала (он срабатывает
    // только между синхронными участками) пометить прогон прерванным.
    if (error.signal || error.status === CONTROL_C_EXIT) await sleep(1000);
    return String(error.stdout ?? error.message).trim();
  }
}

async function run() {
  const results = [];
  const shotDir = makeTempDir('lcd-shots-');
  const removeShots = async () => {
    await removeDir(shotDir);
    cleanups.delete(removeShots);
  };
  cleanups.add(removeShots);
  let shot = 0;

  function report(label, failures, info, { expectFailure = false } = {}) {
    // Ctrl+C прерывает и дочерний measure_dots.py: его пустой ответ — не
    // результат проверки, и печатать ложный FAIL незачем.
    if (interrupted) return;
    const ok = expectFailure ? failures.length > 0 : failures.length === 0;
    results.push({ label, ok });
    const details = expectFailure
      ? (ok ? ` → замечено: ${failures[0]}` : ' → порча НЕ замечена')
      : (ok ? '' : `\n       ${failures.join('\n       ')}`);
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label} — ${info}${details}`);
  }

  /**
   * Сессия браузера с настоящим dpr.
   * @param {number} dpr
   * @param {object} [opts]
   * @param {boolean} [opts.fallback=false] без device-pixel-content-box
   * @param {boolean} [opts.freeze=true] заморозить игру (эталонный кадр)
   */
  async function session(dpr, { fallback = false, freeze = true } = {}) {
    const browser = await launch(dpr);
    const { send } = browser;
    await send('Page.enable');
    await send('Runtime.enable');
    if (freeze) await send('Page.addScriptToEvaluateOnNewDocument', { source: FREEZE_GAME });
    if (fallback) await send('Page.addScriptToEvaluateOnNewDocument', { source: NO_DEVICE_BOX });

    async function loadGame(method, params) {
      const { result: previousPage } = await send('Runtime.evaluate', { expression: 'performance.timeOrigin' });
      await send(method, params);
      // CDP может подтвердить перезагрузку, пока Runtime ещё видит прежний документ.
      const ready = `performance.timeOrigin !== ${previousPage.value} && ${READY}`;
      for (let i = 0; i < 50; i += 1) {
        const { result } = await send('Runtime.evaluate', { expression: ready });
        if (result.value === true) {
          const started = await send('Runtime.evaluate', { expression: `(() => {
            document.getElementById('start-game').click();
            return document.getElementById('menu-panel').hidden;
          })()` });
          if (started.result.value !== true) throw new Error('игра не запустилась из меню');
          await sleep(SETTLE_MS);
          return;
        }
        await sleep(100);
      }
      throw new Error('LCD-экран не готов после загрузки страницы');
    }

    const api = {
      async viewport(width, height, emulatedDpr = 0) {
        await send('Emulation.setDeviceMetricsOverride', {
          width, height, deviceScaleFactor: emulatedDpr, mobile: false,
        });
        await sleep(SETTLE_MS);
      },
      /**
       * Эмуляция вырезов экрана (env(safe-area-inset-*)).
       * @returns {Promise<boolean>} false — браузер такую эмуляцию не умеет
       */
      async safeArea(insets) {
        try {
          await send('Emulation.setSafeAreaInsetsOverride', { insets });
        } catch {
          return false;
        }
        await sleep(SETTLE_MS);
        return true;
      },
      async open() {
        await loadGame('Page.navigate', { url });
      },
      async reload() {
        await loadGame('Page.reload', { ignoreCache: true });
      },
      async state(tamper) {
        const { result } = await send('Runtime.evaluate', { expression: probe(tamper), awaitPromise: true });
        return JSON.parse(result.value);
      },
      /**
       * Полная проверка экрана.
       * @param {object} [opts]
       * @param {boolean} [opts.expectVisible=true] должен ли экран быть виден
       * @param {boolean} [opts.expectExactBuffer=true] буфер = device-pixel-content-box
       * @param {string} [opts.tamper] порча страницы перед замером (самопроверка)
       * @param {boolean} [opts.expectFailure=false] проверка обязана провалиться
       */
      async check(label, {
        expectVisible = true, expectExactBuffer = true, tamper = '', expectFailure = false,
      } = {}) {
        const state = await api.state(tamper);
        const failures = [];

        if (!expectVisible) {
          if (!state.hidden) failures.push('экран виден, хотя кадр не должен помещаться');
          const [bl, bt, br, bb] = state.bezel;
          if (br - bl > 0 || bb - bt > 0) failures.push('скрытый корпус занимает место');
        } else if (state.hidden) {
          failures.push('экран скрыт, хотя должен быть виден');
        }

        if (!state.hidden) {
          const [bufferWidth, bufferHeight] = state.buffer;
          const bufferScale = Math.floor(bufferWidth / FRAME_WIDTH);
          const fitsScale = (size, frame) => size >= frame * bufferScale
            && size <= frame * bufferScale + MAX_BUFFER_EXTRA;
          if (bufferScale < 1 || !fitsScale(bufferWidth, FRAME_WIDTH) || !fitsScale(bufferHeight, FRAME_HEIGHT)) {
            failures.push(`буфер ${state.buffer.join('×')} не соответствует кадру ${FRAME_WIDTH}×${FRAME_HEIGHT} в одном масштабе — экран не подогнан`);
          }
          if (expectExactBuffer) {
            if (!state.deviceBox) {
              failures.push('браузер не сообщил device-pixel-content-box');
            } else {
              const [bw, bh] = state.buffer;
              const [dw, dh] = state.deviceBox;
              if (bw !== dw || bh !== dh) failures.push(`buffer ${bw}×${bh} ≠ device ${dw}×${dh}`);
            }
          }
          const { content } = state;
          if (!content) {
            failures.push('буфер canvas не прочитан');
          } else if (content.error) {
            failures.push(content.error);
          } else if (content.mismatches > 0) {
            const { x, y, want } = content.first;
            failures.push(`кадр не совпал с эталоном: ${content.mismatches} пикс. (не хватает «чернил»: ${content.missing}), `
              + `первый — (${x}, ${y}), ожидались ${want ? '«чернила»' : 'не «чернила»'}`);
          }
          const [bl, bt, br, bb] = state.bezel;
          const [sl, st, sr, sb] = state.slot;
          const eps = 0.01;
          if (bl < sl - eps || bt < st - eps || br > sr + eps || bb > sb + eps) {
            failures.push(`bezel [${state.bezel.map((v) => v.toFixed(3))}] вне slot [${state.slot.map((v) => v.toFixed(3))}]`);
          }
        }

        shot += 1;
        const file = join(shotDir, `shot-${shot}.png`);
        // Снимаем только область экрана (slot): весь экран нам не нужен, а
        // разбор большого PNG на чистом Python — самая медленная часть.
        const [sl, st, sr, sb] = state.slot;
        const { data } = await send('Page.captureScreenshot', {
          format: 'png',
          clip: { x: sl, y: st, width: sr - sl, height: sb - st, scale: 1 },
        });
        writeFileSync(file, Buffer.from(data, 'base64'));
        const scale = Math.floor(state.buffer[0] / FRAME_WIDTH);
        let dots;
        if (state.hidden) {
          // Не «НЕЛЬЗЯ ИЗМЕРИТЬ»: так measure_dots отвечает и тогда, когда
          // чернила есть, но шаг сетки по ним не определить.
          const out = await runPython(file, ['--ink']);
          const count = Number(/ЧЕРНИЛ: (\d+)/.exec(out)?.[1] ?? NaN);
          if (count !== 0) failures.push(`экран скрыт, но на снимке «чернила»: ${out}`);
          dots = count === 0 ? 'чернил на снимке нет' : `на снимке ${out}`;
        } else if (scale < MIN_MEASURABLE_SCALE) {
          const out = await runPython(file, ['--ink']);
          const count = Number(/ЧЕРНИЛ: (\d+)/.exec(out)?.[1] ?? 0);
          if (count === 0) failures.push(`на скриншоте нет точек: ${out}`);
          dots = `масштаб ${scale}: точки без зазора, на снимке ${count} пикс. чернил`;
        } else {
          const out = await runPython(file);
          const even = out.startsWith('РОВНО');
          if (!even) failures.push(`dots: ${out}`);
          dots = `масштаб ${scale}, точки ${even ? 'ровные' : 'НЕРОВНЫЕ'}`;
        }

        const frameInfo = state.content?.mismatches === 0 ? ', кадр = эталон' : '';
        const info = state.hidden
          ? `экран скрыт, ${dots}`
          : `буфер ${state.buffer.join('×')}${frameInfo}, ${dots}`;
        report(label, failures, info, { expectFailure });
      },
      close: browser.close,
    };
    return api;
  }

  async function withSession(dpr, options, body) {
    const page = await session(dpr, options);
    try {
      await body(page);
    } finally {
      await page.close();
    }
  }

  if ('smoke' in args) {
    // Быстрая проверка самого инструмента: один запуск браузера, одна проверка.
    try {
      await withSession(2.625, {}, async (page) => {
        await page.viewport(393, 852);
        await page.open();
        await page.check('smoke 393×852 @2.625');
      });
    } finally {
      await removeShots();
    }
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\nИтого: ${results.length - failed}/${results.length} проверок прошло`);
    process.exitCode = failed > 0 ? 1 : 0;
    return;
  }

  try {
    console.log('— Настоящий dpr, разные размеры окна');
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.625, 3]) {
      await withSession(dpr, {}, async (page) => {
        await page.viewport(393, 852);
        await page.open();
        for (const [w, h] of [[393, 852], [412, 915], [360, 740], [393, 375]]) {
          await page.viewport(w, h);
          await page.check(`${w}×${h} @${dpr}`);
        }
      });
    }

    console.log('— Сжатие и восстановление окна (ревью №1)');
    await withSession(2.625, {}, async (page) => {
      await page.viewport(393, 852);
      await page.open();
      await page.check('393×852 @2.625 до');
      await page.viewport(393, 80);
      await page.check('393×80 @2.625 сжато', { expectVisible: false });
      await page.viewport(393, 852);
      await page.check('393×852 @2.625 восстановлено');
      await page.viewport(393, 600);
      await page.viewport(393, 852);
      await page.check('393×852 @2.625 после 393×600');
    });

    console.log('— Смена одного dpr без события, эмуляция (ревью №2)');
    // Игра идёт: здесь важен именно тик — draw() должен заметить
    // смену dpr, о которой браузер не сообщает событием.
    await withSession(1, { freeze: false }, async (page) => {
      await page.viewport(390, 844, 1.5);
      await page.open();
      const before = (await page.state()).buffer;
      await page.viewport(390, 844, 2.625);
      const after = (await page.state()).buffer;
      await page.reload();
      const fresh = (await page.state()).buffer;
      const failures = [];
      if (after.join() === before.join()) failures.push(`буфер не изменился: ${before.join('×')}`);
      if (after.join() !== fresh.join()) failures.push(`буфер ${after.join('×')}, а после перезагрузки ${fresh.join('×')}`);
      report('390×844: dpr 1.5 → 2.625', failures, `буфер ${before.join('×')} → ${after.join('×')} (свежая загрузка: ${fresh.join('×')})`);
    });

    console.log('— Малая область и точное попадание (ревью №4)');
    await withSession(1, {}, async (page) => {
      await page.viewport(320, 80);
      await page.open();
      await page.check('320×80 @1', { expectVisible: false });
      await page.viewport(376, 800);
      await page.check('376×800 @1');
    });
    await withSession(1.25, {}, async (page) => {
      await page.viewport(393, 375);
      await page.open();
      await page.check('393×375 @1.25 (дробная высота области)');
    });

    console.log('— Запасной путь без device-pixel-content-box (ревью №3)');
    for (const dpr of [1.25, 1.5, 1.75, 2, 2.625, 3]) {
      await withSession(dpr, { fallback: true }, async (page) => {
        await page.viewport(393, 852);
        await page.open();
        await page.check(`fallback 393×852 @${dpr}`, { expectExactBuffer: false });
        await page.viewport(412, 915);
        await page.check(`fallback 412×915 @${dpr}`, { expectExactBuffer: false });
      });
    }

    console.log('— Смена ориентации с вырезами экрана (ревью №4)');
    for (const dpr of [2.625, 3]) {
      await withSession(dpr, {}, async (page) => {
        await page.viewport(393, 852);
        await page.safeArea({ top: 47, left: 0, bottom: 34, right: 0 });
        await page.open();
        await page.check(`393×852 @${dpr} портрет, вырезы`);
        await page.viewport(844, 390);
        const emulated = await page.safeArea({ top: 0, left: 47, bottom: 21, right: 47 });
        await page.check(`844×390 @${dpr} ландшафт${emulated ? ', вырезы' : ' (вырезы не эмулируются)'}`);
        await page.viewport(393, 852);
        await page.safeArea({ top: 47, left: 0, bottom: 34, right: 0 });
        await page.check(`393×852 @${dpr} снова портрет`);
      });
    }

    console.log('— Самопроверка: испорченная страница обязана провалить проверку');
    await withSession(1.25, {}, async (page) => {
      const spoiled = (label, tamper) => page.check(`порча: ${label}`, { tamper, expectFailure: true });
      await page.viewport(393, 852);
      await page.open();
      await spoiled('корпус скрыт', TAMPER_HIDE_BEZEL);
      await page.reload();
      await spoiled('canvas залит фоном, масштаб ≥ 5', TAMPER_BLANK_CANVAS);
      await page.reload();
      await spoiled('осталась одна верхняя граница рамки, масштаб ≥ 5', TAMPER_TOP_ROW_ONLY);
      await page.reload();
      await spoiled('стёрта одна точка кадра, масштаб ≥ 5', TAMPER_ERASE_ONE_DOT);
      await page.viewport(360, 740);
      await page.reload();
      await spoiled('canvas залит фоном, масштаб < 5', TAMPER_BLANK_CANVAS);
      await page.reload();
      await spoiled('осталась одна верхняя граница рамки, масштаб < 5', TAMPER_TOP_ROW_ONLY);
      await page.reload();
      await spoiled('стёрта одна точка кадра, масштаб < 5', TAMPER_ERASE_ONE_DOT);
      await page.viewport(393, 80);
      await page.reload();
      await page.check('порча: экран виден там, где должен быть скрыт', { expectVisible: true, expectFailure: true });
      await page.check('порча: «чернила» 2×2 на месте скрытого экрана', {
        expectVisible: false, tamper: TAMPER_INK_IN_SLOT, expectFailure: true,
      });
    });
  } finally {
    await removeShots();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nИтого: ${results.length - failed}/${results.length} проверок прошло`);
  process.exitCode = failed > 0 ? 1 : 0;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
