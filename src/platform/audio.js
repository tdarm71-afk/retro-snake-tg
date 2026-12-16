const SOUND_KEY = 'retro_snake_sound';
const TONES = {
  food: [740, 988],
  error: [392, 262],
  success: [523, 659, 784],
};
const NOTE_TIME = 0.065;

/** Короткие сигналы игры. Аудиоконтекст открывается по действию игрока. */
export function createGameAudio({ win = window, storage }) {
  const AudioContext = win.AudioContext ?? win.webkitAudioContext;
  let context;
  let enabled = true;
  try { enabled = storage?.getItem(SOUND_KEY) !== 'off'; }
  catch { /* Настройка останется доступна до закрытия страницы. */ }

  function unlock() {
    if (!enabled || !AudioContext) return;
    try {
      context ??= new AudioContext();
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch { /* В среде без звука игра продолжает работать. */ }
  }

  return {
    get enabled() { return enabled; },
    unlock,
    setEnabled(value) {
      enabled = value;
      try { storage?.setItem(SOUND_KEY, enabled ? 'on' : 'off'); }
      catch { /* Настройка остаётся в памяти. */ }
      if (enabled) unlock();
    },
    play(cue) {
      if (!enabled || context?.state !== 'running') return;
      const frequencies = TONES[cue];
      const start = context.currentTime;
      const end = start + frequencies.length * NOTE_TIME;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.type = 'square';
      frequencies.forEach((frequency, index) => {
        tone.frequency.setValueAtTime(frequency, start + index * NOTE_TIME);
      });
      volume.gain.setValueAtTime(0.001, start);
      volume.gain.linearRampToValueAtTime(0.04, start + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.001, end);
      tone.connect(volume).connect(context.destination);
      tone.onended = () => {
        tone.disconnect();
        volume.disconnect();
      };
      tone.start(start);
      tone.stop(end);
    },
  };
}
