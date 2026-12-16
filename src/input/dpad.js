// Экранная крестовина: кнопки с data-direction="up|down|left|right".
// Срабатывает на pointerdown, а не на click: click приходит только после
// отпускания и на мобильных с задержкой — для змейки это потерянный ход.

/**
 * @param {HTMLElement} root контейнер с кнопками
 * @param {(direction: string) => void} onDirection
 * @returns {() => void} отписка
 */
export function bindDpad(root, onDirection) {
  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    const button = event.target?.closest?.('[data-direction]');
    if (!button || !root.contains(button)) return;
    // Без фокуса на кнопке, выделения текста и эмуляции мыши после касания.
    event.preventDefault();
    onDirection(button.dataset.direction);
  };
  // Долгое нажатие не должно открывать контекстное меню.
  const onContextMenu = (event) => event.preventDefault();

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('contextmenu', onContextMenu);
  return () => {
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('contextmenu', onContextMenu);
  };
}
