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
  // Кнопка, нажатая с клавиатуры (Tab → Enter/пробел), даёт только click,
  // без pointerdown. У такого click detail === 0; у click после касания
  // или мыши detail ≥ 1 — его уже обработал pointerdown.
  const onClick = (event) => {
    if (event.detail !== 0) return;
    const button = event.target?.closest?.('[data-direction]');
    if (!button || !root.contains(button)) return;
    onDirection(button.dataset.direction);
  };
  // Долгое нажатие не должно открывать контекстное меню.
  const onContextMenu = (event) => event.preventDefault();

  const listeners = [
    ['pointerdown', onPointerDown],
    ['click', onClick],
    ['contextmenu', onContextMenu],
  ];
  for (const [type, listener] of listeners) root.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of listeners) root.removeEventListener(type, listener);
  };
}
