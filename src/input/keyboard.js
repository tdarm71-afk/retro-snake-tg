// Клавиатура → направление. По event.code (физическая клавиша), поэтому
// WASD работают и в русской раскладке.

/** Клавиша → направление. Цифры — как на кнопочном телефоне (2 вверх, 8 вниз),
 *  цифровой блок — как на нём нарисовано (8 вверх, 2 вниз). */
export const KEY_DIRECTIONS = Object.freeze({
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
  Digit2: 'up',
  Digit8: 'down',
  Digit4: 'left',
  Digit6: 'right',
  Numpad8: 'up',
  Numpad2: 'down',
  Numpad4: 'left',
  Numpad6: 'right',
});

/**
 * @param {{ code: string, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} event
 * @returns {string | null} направление или null, если клавиша не наша
 */
export function keyToDirection(event) {
  // Сочетания (Ctrl+W, Alt+←) оставляем браузеру и системе.
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  return Object.hasOwn(KEY_DIRECTIONS, event.code) ? KEY_DIRECTIONS[event.code] : null;
}

/**
 * @param {EventTarget} target обычно window
 * @param {(direction: string) => void} onDirection
 * @returns {() => void} отписка
 */
export function bindKeyboard(target, onDirection) {
  const onKeyDown = (event) => {
    const direction = keyToDirection(event);
    if (!direction) return;
    // Стрелки не должны прокручивать страницу.
    event.preventDefault();
    // Автоповтор при удержании ничего не добавляет: повтор того же
    // направления очередь всё равно отбросит.
    if (event.repeat) return;
    onDirection(direction);
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
