#!/usr/bin/env node
// Проверка LCD-экрана в настоящем браузере (Chromium: Edge/Chrome) через
// Chrome DevTools Protocol. Без зависимостей: Node 22+ (встроенный WebSocket)
// и Python 3 для tools/measure_dots.py.
//
// Использование:
//   python -m http.server 8000          # в корне репозитория, отдельно
//   node tools/lcd-check.mjs [--url http://127.0.0.1:8000/] [--browser путь]
//
// Сценарии повторяют найденные в ревью PR #2 случаи: дробный dpr, сжатие и
// восстановление окна, смена одного dpr без события, слишком маленькая
// область, точное попадание, запасной путь без device-pixel-content-box.
// Для каждого шага проверяется:
//   buffer   — буфер canvas совпадает с его размером в физических пикселях;
//   bezel    — корпус не выходит за область экрана (или скрыт);
//   dots     — все точки кадра на скриншоте одной ширины и на одной сетке.
// Код выхода 1, если хоть одна проверка не прошла.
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
/** Ширина кадра для поля 20×12 (см. getLayout). */
const FRAME_WIDTH = 83;
/** Ниже этого масштаба между точками нет зазора и measure_dots неприменим. */
const MIN_MEASURABLE_SCALE = 5;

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
  const profile = mkdtempSync(join(tmpdir(), 'lcd-check-'));
  const proc = spawn(findBrowser(), [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--remote-debugging-port=0',
    `--force-device-scale-factor=${dpr}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i += 1) await sleep(100);
  if (!existsSync(portFile)) throw new Error('браузер не открыл порт отладки');
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();

  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}`));
      else resolve(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const close = async () => {
    ws.close();
    proc.kill();
    // Профиль может быть ещё занят процессом браузера — удаляем с повторами.
    for (let i = 0; i < 20; i += 1) {
      try {
        rmSync(profile, { recursive: true, force: true });
        return;
      } catch {
        await sleep(100);
      }
    }
  };
  return { send, close };
}

// Состояние страницы: буфер canvas, его точный размер в физических пикселях
// (тот же device-pixel-content-box, что видит рендерер), прямоугольники.
const PROBE = `(async () => {
  const canvas = document.getElementById('lcd');
  const bezel = canvas.parentElement;
  const slot = document.getElementById('screen-slot');
  const hidden = getComputedStyle(canvas).display === 'none' || bezel.hidden;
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

function measureDots(file) {
  try {
    return execFileSync('python', [join(here, 'measure_dots.py'), file], {
      encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    }).trim();
  } catch (error) {
    return String(error.stdout ?? error.message).trim();
  }
}

async function run() {
  const results = [];
  const shotDir = mkdtempSync(join(tmpdir(), 'lcd-shots-'));
  let shot = 0;

  function report(label, failures, info) {
    const ok = failures.length === 0;
    results.push({ label, ok });
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label} — ${info}${ok ? '' : `\n       ${failures.join('\n       ')}`}`);
  }

  /** Сессия браузера с настоящим dpr. */
  async function session(dpr, { fallback = false } = {}) {
    const browser = await launch(dpr);
    const { send } = browser;
    await send('Page.enable');
    await send('Runtime.enable');
    if (fallback) await send('Page.addScriptToEvaluateOnNewDocument', { source: NO_DEVICE_BOX });

    const api = {
      async viewport(width, height, emulatedDpr = 0) {
        await send('Emulation.setDeviceMetricsOverride', {
          width, height, deviceScaleFactor: emulatedDpr, mobile: false,
        });
        await sleep(SETTLE_MS);
      },
      async open() {
        await send('Page.navigate', { url });
        await api.waitReady();
      },
      async reload() {
        await send('Page.reload', { ignoreCache: true });
        await api.waitReady();
      },
      /**
       * Ждёт, пока страница загрузится и экран будет подогнан (или скрыт).
       * Не дождались за 5 с — не падаем: check() отметит неподогнанный буфер.
       */
      async waitReady() {
        for (let i = 0; i < 50; i += 1) {
          const { result } = await send('Runtime.evaluate', { expression: READY });
          if (result.value === true) break;
          await sleep(100);
        }
        await sleep(SETTLE_MS);
      },
      async state() {
        const { result } = await send('Runtime.evaluate', { expression: PROBE, awaitPromise: true });
        return JSON.parse(result.value);
      },
      /** Полная проверка: буфер, корпус, точки на скриншоте. */
      async check(label, { expectExactBuffer = true } = {}) {
        const state = await api.state();
        const failures = [];

        const extra = state.buffer[0] - FRAME_WIDTH * Math.floor(state.buffer[0] / FRAME_WIDTH);
        if (!state.hidden && (state.buffer[0] < FRAME_WIDTH || extra > 2)) {
          failures.push(`буфер ${state.buffer.join('×')} не соответствует кадру ${FRAME_WIDTH}·scale — экран не подогнан`);
        }
        if (!state.hidden && expectExactBuffer) {
          if (!state.deviceBox) {
            failures.push('браузер не сообщил device-pixel-content-box');
          } else {
            const [bw, bh] = state.buffer;
            const [dw, dh] = state.deviceBox;
            if (bw !== dw || bh !== dh) failures.push(`buffer ${bw}×${bh} ≠ device ${dw}×${dh}`);
          }
        }
        if (!state.hidden) {
          const [bl, bt, br, bb] = state.bezel;
          const [sl, st, sr, sb] = state.slot;
          const eps = 0.01;
          if (bl < sl - eps || bt < st - eps || br > sr + eps || bb > sb + eps) {
            failures.push(`bezel [${state.bezel.map((v) => v.toFixed(2))}] вне slot [${state.slot.map((v) => v.toFixed(2))}]`);
          }
        }

        shot += 1;
        const file = join(shotDir, `shot-${shot}.png`);
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(file, Buffer.from(data, 'base64'));
        const scale = Math.floor(state.buffer[0] / FRAME_WIDTH);
        let dots;
        if (state.hidden) {
          dots = measureDots(file);
          if (!dots.startsWith('НЕЛЬЗЯ ИЗМЕРИТЬ')) failures.push(`экран скрыт, но на снимке точки: ${dots}`);
          dots = 'точек нет';
        } else if (scale < MIN_MEASURABLE_SCALE) {
          dots = `масштаб ${scale}: точки без зазора, замер пропущен`;
        } else {
          dots = measureDots(file);
          const even = dots.startsWith('РОВНО');
          if (!even) failures.push(`dots: ${dots}`);
          dots = `масштаб ${scale}, точки ${even ? 'ровные' : 'НЕРОВНЫЕ'}`;
        }

        const info = state.hidden ? 'экран скрыт' : `буфер ${state.buffer.join('×')}, ${dots}`;
        report(label, failures, info);
      },
      close: browser.close,
    };
    return api;
  }

  try {
    console.log('— Настоящий dpr, разные размеры окна');
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.625, 3]) {
      const page = await session(dpr);
      try {
        await page.viewport(393, 852);
        await page.open();
        await page.check(`393×852 @${dpr}`);
        await page.viewport(412, 915);
        await page.check(`412×915 @${dpr}`);
        await page.viewport(360, 740);
        await page.check(`360×740 @${dpr}`);
      } finally {
        await page.close();
      }
    }

    console.log('— Сжатие и восстановление окна (ревью №1)');
    {
      const page = await session(2.625);
      try {
        await page.viewport(393, 852);
        await page.open();
        await page.check('393×852 @2.625 до');
        await page.viewport(393, 80);
        await page.check('393×80 @2.625 сжато');
        await page.viewport(393, 852);
        await page.check('393×852 @2.625 восстановлено');
        await page.viewport(393, 600);
        await page.viewport(393, 852);
        await page.check('393×852 @2.625 после 393×600');
      } finally {
        await page.close();
      }
    }

    console.log('— Смена одного dpr без события, эмуляция (ревью №2)');
    {
      const page = await session(1);
      try {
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
      } finally {
        await page.close();
      }
    }

    console.log('— Малая область и точное попадание (ревью №4)');
    {
      const page = await session(1);
      try {
        await page.viewport(320, 80);
        await page.open();
        await page.check('320×80 @1');
        await page.viewport(376, 800);
        await page.check('376×800 @1');
      } finally {
        await page.close();
      }
    }

    console.log('— Запасной путь без device-pixel-content-box (ревью №3)');
    for (const dpr of [1.25, 1.5, 1.75, 2, 2.625, 3]) {
      const page = await session(dpr, { fallback: true });
      try {
        await page.viewport(393, 852);
        await page.open();
        await page.check(`fallback 393×852 @${dpr}`, { expectExactBuffer: false });
        await page.viewport(412, 915);
        await page.check(`fallback 412×915 @${dpr}`, { expectExactBuffer: false });
      } finally {
        await page.close();
      }
    }
  } finally {
    rmSync(shotDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nИтого: ${results.length - failed}/${results.length} проверок прошло`);
  process.exitCode = failed > 0 ? 1 : 0;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
