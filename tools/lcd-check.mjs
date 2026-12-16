#!/usr/bin/env node
// Проверка LCD-экрана в настоящем браузере (Chromium: Edge/Chrome) через
// Chrome DevTools Protocol. Без зависимостей: Node 22+ (встроенный WebSocket)
// и Python 3 для tools/measure_dots.py.
//
// Использование:
//   python -m http.server 8000          # в корне репозитория, отдельно
//   node tools/lcd-check.mjs [--url http://127.0.0.1:8000/] [--browser путь] [--smoke]
//   (--smoke — одна проверка вместо полного прогона, ~7 мин)
//
// Сценарии повторяют найденные в ревью PR #2 случаи: дробный dpr, сжатие и
// восстановление окна, смена одного dpr без события, слишком маленькая
// область, точное попадание, запасной путь без device-pixel-content-box.
// Для каждого шага проверяется:
//   visible  — экран виден или скрыт ровно так, как ожидает сценарий;
//              скрытый корпус не занимает места;
//   buffer   — буфер canvas совпадает с его размером в физических пикселях;
//   content  — в буфере нарисована рамка поля, а зазор внутри неё пуст
//              (ловит пустой или залитый canvas при любом масштабе);
//   bezel    — корпус не выходит за область экрана;
//   dots     — все точки кадра на скриншоте одной ширины и на одной сетке
//              (при масштабе < 5 точки без зазора — тогда проверяется лишь,
//              что на скриншоте вообще есть «чернила»).
// В конце — самопроверка: инструмент портит страницу (прячет корпус,
// заливает canvas фоном) и убеждается, что проверка это замечает.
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
/** Размер кадра для поля 20×12 (см. getLayout в src/render/frame.js). */
const FRAME_WIDTH = 83;
const FRAME_HEIGHT = 58;
/** Строка кадра с верхней границей рамки поля (= HUD_HEIGHT). */
const FRAME_TOP_ROW = 7;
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
    // proc.kill() в Windows завершает только главный процесс, а дочерние
    // процессы браузера остаются висеть. Поэтому: штатное закрытие через
    // CDP, а если браузер не вышел — принудительно всё дерево процессов.
    const exited = new Promise((resolve) => {
      if (proc.exitCode !== null) resolve();
      else proc.once('exit', resolve);
    });
    try {
      await Promise.race([send('Browser.close'), sleep(2000)]);
    } catch {
      // соединение могло закрыться раньше ответа — это нормально
    }
    ws.close();
    await Promise.race([exited, sleep(3000)]);
    if (proc.exitCode === null) {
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

// Состояние страницы. Сначала (синхронно, до любых await) выполняется
// tamper — порча страницы для самопроверки — и читается содержимое буфера.
// Затем — точный размер canvas в физических пикселях (тот же
// device-pixel-content-box, что видит рендерер) и прямоугольники.
const probe = (tamper = '') => `(async () => {
  ${tamper}
  const canvas = document.getElementById('lcd');
  const bezel = canvas.parentElement;
  const slot = document.getElementById('screen-slot');
  const hidden = getComputedStyle(canvas).display === 'none' || bezel.hidden;

  let frameDrawn = null;
  let interiorClear = null;
  if (!hidden) {
    const w = canvas.width;
    const h = canvas.height;
    const s = Math.floor(w / ${FRAME_WIDTH});
    const ox = Math.floor((w - ${FRAME_WIDTH} * s) / 2);
    const oy = Math.floor((h - ${FRAME_HEIGHT} * s) / 2);
    if (s >= 1) {
      const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
      const ink = (x, y) => {
        const i = (y * w + x) * 4;
        return data[i] < 70 && data[i + 1] - data[i + 2] > 12;
      };
      const cols = [...Array(${FRAME_WIDTH}).keys()];
      frameDrawn = cols.every((x) => ink(ox + x * s, oy + ${FRAME_TOP_ROW} * s));
      interiorClear = cols.slice(1, -1).every((x) => !ink(ox + x * s, oy + ${FRAME_TOP_ROW + 1} * s));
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
    frameDrawn,
    interiorClear,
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

// Порча страницы для самопроверки инструмента.
const TAMPER_HIDE_BEZEL = `document.getElementById('lcd').parentElement.hidden = true;`;
const TAMPER_BLANK_CANVAS = `{
  const c = document.getElementById('lcd');
  const x = c.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.fillStyle = '#b3c38e';
  x.fillRect(0, 0, c.width, c.height);
}`;

function runPython(file, extra = []) {
  try {
    return execFileSync('python', [join(here, 'measure_dots.py'), ...extra, file], {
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

  function report(label, failures, info, { expectFailure = false } = {}) {
    const ok = expectFailure ? failures.length > 0 : failures.length === 0;
    results.push({ label, ok });
    const details = expectFailure
      ? (ok ? ` → замечено: ${failures[0]}` : ' → порча НЕ замечена')
      : (ok ? '' : `\n       ${failures.join('\n       ')}`);
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label} — ${info}${details}`);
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
          const extra = state.buffer[0] - FRAME_WIDTH * Math.floor(state.buffer[0] / FRAME_WIDTH);
          if (state.buffer[0] < FRAME_WIDTH || extra > 2) {
            failures.push(`буфер ${state.buffer.join('×')} не соответствует кадру ${FRAME_WIDTH}·scale — экран не подогнан`);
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
          if (!state.frameDrawn) failures.push('в буфере не нарисована рамка поля');
          if (state.interiorClear === false) failures.push('зазор внутри рамки не пуст');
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
          const out = runPython(file);
          if (!out.startsWith('НЕЛЬЗЯ ИЗМЕРИТЬ')) failures.push(`экран скрыт, но на снимке точки: ${out}`);
          dots = 'точек нет';
        } else if (scale < MIN_MEASURABLE_SCALE) {
          const out = runPython(file, ['--ink']);
          const count = Number(/ЧЕРНИЛ: (\d+)/.exec(out)?.[1] ?? 0);
          if (count === 0) failures.push(`на скриншоте нет точек: ${out}`);
          dots = `масштаб ${scale}: точки без зазора, на снимке ${count} пикс. чернил`;
        } else {
          const out = runPython(file);
          const even = out.startsWith('РОВНО');
          if (!even) failures.push(`dots: ${out}`);
          dots = `масштаб ${scale}, точки ${even ? 'ровные' : 'НЕРОВНЫЕ'}`;
        }

        const info = state.hidden ? 'экран скрыт' : `буфер ${state.buffer.join('×')}, ${dots}`;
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
      rmSync(shotDir, { recursive: true, force: true });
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
    await withSession(1, {}, async (page) => {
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

    console.log('— Самопроверка: испорченная страница обязана провалить проверку');
    await withSession(1.25, {}, async (page) => {
      await page.viewport(393, 852);
      await page.open();
      await page.check('порча: корпус скрыт', { tamper: TAMPER_HIDE_BEZEL, expectFailure: true });
      await page.reload();
      await page.check('порча: canvas залит фоном, масштаб ≥ 5', { tamper: TAMPER_BLANK_CANVAS, expectFailure: true });
      await page.viewport(360, 740);
      await page.check('порча: canvas залит фоном, масштаб < 5', { tamper: TAMPER_BLANK_CANVAS, expectFailure: true });
      await page.viewport(393, 80);
      await page.check('порча: экран виден там, где должен быть скрыт', { expectVisible: true, expectFailure: true });
    });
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
