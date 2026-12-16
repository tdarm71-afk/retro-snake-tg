/** Связывает игру с Telegram после загрузки SDK. В браузере методы ничего не делают. */
export function createTelegramPlatform({ win = window, onBack, onInactive, onStorage }) {
  let app = null;
  let playing = false;
  let canGoBack = false;

  function syncScreen() {
    if (app?.isVersionAtLeast?.('6.1')) {
      if (canGoBack) app.BackButton?.show();
      else app.BackButton?.hide();
    }
    if (app?.isVersionAtLeast?.('7.7')) {
      if (playing) app.disableVerticalSwipes?.();
      else app.enableVerticalSwipes?.();
    }
  }

  function connect() {
    if (app) return;
    const sdk = win.Telegram?.WebApp;
    if (!sdk || (!sdk.initData && (!sdk.platform || sdk.platform === 'unknown'))) return;
    app = sdk;

    function syncTheme() {
      win.document.documentElement.dataset.telegramTheme = app.colorScheme === 'light' ? 'light' : 'dark';
    }
    syncTheme();
    app.onEvent?.('themeChanged', syncTheme);
    if (app.isVersionAtLeast?.('8.0')) app.onEvent?.('deactivated', onInactive);
    if (app.isVersionAtLeast?.('6.1')) app.BackButton?.onClick(onBack);
    syncScreen();
    const storage = app.isVersionAtLeast?.('6.9') ? app.CloudStorage : null;
    onStorage(storage, app.initDataUnsafe?.user?.id);
    app.ready?.();
    app.expand?.();
  }

  win.document.getElementById('telegram-sdk')?.addEventListener('load', connect, { once: true });
  connect();

  return {
    setScreen(screen) {
      playing = screen.playing;
      canGoBack = screen.canGoBack;
      syncScreen();
    },
    feedback(event) {
      if (!app?.isVersionAtLeast?.('6.1')) return;
      if (event === 'food') app.HapticFeedback?.impactOccurred('light');
      else app.HapticFeedback?.notificationOccurred(event);
    },
  };
}
