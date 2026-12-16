import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createRecordStore } from '../src/platform/records.js';
import { createTelegramPlatform } from '../src/platform/telegram.js';

test('рекорд сохраняется при сбое облака и не смешивается между аккаунтами', () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value) };
  const scores = [];
  const records = createRecordStore({ storage, onChange: (best) => scores.push(best) });
  records.useTelegram({
    getItem: (key, done) => done('offline'),
    setItem() { assert.fail('без чтения нельзя перезаписывать облако'); },
  }, 42);
  records.record(10);
  records.record(5);
  assert.equal(scores.at(-1), 10);

  createRecordStore({ storage, onChange: (best) => scores.push(best) }).useTelegram(null, 43);
  assert.equal(scores.at(-1), 0);
  createRecordStore({ storage, onChange: (best) => scores.push(best) }).useTelegram(null, 42);
  assert.equal(scores.at(-1), 10);
});

test('рекорд, установленный во время записи, отправляется после её подтверждения', () => {
  const writes = [];
  const scores = [];
  const records = createRecordStore({ onChange: (best) => scores.push(best) });
  records.useTelegram({
    getItem: (key, done) => done(null, '12'),
    setItem: (key, value, done) => writes.push({ value, done }),
  }, 42);
  assert.equal(scores.at(-1), 12);
  records.record(15);
  records.record(20);
  assert.deepEqual(writes.map(({ value }) => value), ['15']);
  writes[0].done(null, true);
  assert.deepEqual(writes.map(({ value }) => value), ['15', '20']);
  writes[1].done(null, true);
  assert.equal(scores.at(-1), 20);
});

test('давно открытая игра учитывает более высокий рекорд с другого устройства', () => {
  let sharedScore = '';
  const cloud = {
    getItem: (key, done) => done(null, sharedScore),
    setItem(key, value, done) {
      sharedScore = value;
      done(null, true);
    },
  };
  const desktopScores = [];
  const desktop = createRecordStore({ onChange: (best) => desktopScores.push(best) });
  const phone = createRecordStore({ onChange() {} });
  desktop.useTelegram(cloud, 42);
  phone.useTelegram(cloud, 42);

  phone.record(20);
  desktop.record(10);
  assert.equal(sharedScore, '20');
  assert.equal(desktopScores.at(-1), 20);
});

test('Telegram управляет свайпами и кнопкой назад при смене экрана', () => {
  const calls = [];
  const events = new Map();
  const app = {
    platform: 'android',
    colorScheme: 'dark',
    isVersionAtLeast: () => true,
    onEvent: (name, action) => events.set(name, action),
    ready: () => calls.push('ready'),
    expand: () => calls.push('expand'),
    disableVerticalSwipes: () => calls.push('disable'),
    enableVerticalSwipes: () => calls.push('enable'),
    BackButton: {
      show: () => calls.push('show'),
      hide: () => calls.push('hide'),
      onClick: (action) => events.set('back', action),
    },
  };
  const root = { dataset: {} };
  const win = { Telegram: { WebApp: app }, document: { documentElement: root, getElementById: () => null } };
  const platform = createTelegramPlatform({
    win, onBack: () => calls.push('back'), onInactive: () => calls.push('pause'), onStorage() {},
  });
  assert.deepEqual(calls, ['hide', 'enable', 'ready', 'expand']);
  platform.setScreen({ playing: true, canGoBack: true });
  events.get('back')();
  events.get('deactivated')();
  assert.deepEqual(calls.slice(-4), ['show', 'disable', 'back', 'pause']);
  app.colorScheme = 'light';
  events.get('themeChanged')();
  assert.equal(root.dataset.telegramTheme, 'light');
});
