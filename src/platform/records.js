const RECORD_KEY = 'retro_snake_best';

function parseScore(value) {
  const score = Number(value);
  return Number.isSafeInteger(score) && score >= 0 ? score : 0;
}

/** Личный рекорд хранится локально и синхронизируется с Telegram, когда доступна сеть. */
export function createRecordStore({ storage, onChange }) {
  let localKey = RECORD_KEY;
  let sessionBest = 0;
  let best = readLocal();
  let cloud = null;
  let cloudBest = -1;
  let syncing = false;

  function readLocal() {
    try { return parseScore(storage?.getItem(localKey)); }
    catch { return 0; }
  }

  function saveLocal() {
    try { storage?.setItem(localKey, String(best)); }
    catch { /* Рекорд остаётся в памяти, если хранилище закрыто. */ }
  }

  function updateBest(next) {
    if (next <= best) return;
    best = next;
    saveLocal();
    onChange(best);
  }

  function syncCloud() {
    if (!cloud || syncing || best <= cloudBest) return;
    syncing = true;
    try {
      // Пока игра была открыта здесь, рекорд мог вырасти на другом устройстве.
      cloud.getItem(RECORD_KEY, (error, value) => {
        if (error) {
          syncing = false;
          return;
        }
        cloudBest = parseScore(value);
        updateBest(Math.max(cloudBest, readLocal()));
        if (best <= cloudBest) {
          syncing = false;
          return;
        }

        const pending = best;
        try {
          cloud.setItem(RECORD_KEY, String(pending), (writeError, stored) => {
            syncing = false;
            if (writeError || stored !== true) return;
            cloudBest = pending;
            syncCloud();
          });
        } catch { syncing = false; }
      });
    } catch { syncing = false; }
  }

  onChange(best);
  return {
    record(score) {
      sessionBest = Math.max(sessionBest, parseScore(score));
      updateBest(Math.max(sessionBest, readLocal()));
      syncCloud();
    },

    useTelegram(api, userId) {
      // Аккаунты Telegram используют отдельные локальные записи.
      localKey = Number.isSafeInteger(userId) ? `${RECORD_KEY}_tg_${userId}` : `${RECORD_KEY}_tg`;
      best = Math.max(sessionBest, readLocal());
      saveLocal();
      onChange(best);

      if (!api?.getItem || !api?.setItem) return;
      cloud = api;
      syncCloud();
    },
  };
}
