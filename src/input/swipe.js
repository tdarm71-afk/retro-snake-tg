// Свайпы → направление. Поворот срабатывает, как только палец прошёл
// порог, не дожидаясь отпускания; после этого отсчёт идёт от текущей
// точки, так что одним жестом «вправо, затем вниз» можно сделать два
// поворота подряд. Работает через Pointer Events (палец, перо, мышь).
//
// Чтобы браузер не забирал жест под прокрутку или масштаб, у поверхности
// должен быть touch-action: none (см. styles.css).

/** Порог свайпа в CSS-пикселях. */
export const SWIPE_THRESHOLD = 24;

/**
 * Направление смещения по преобладающей оси.
 * @param {number} dx
 * @param {number} dy
 * @param {number} [threshold]
 * @returns {string | null} null — смещение меньше порога или ровно по диагонали
 */
export function swipeDirection(dx, dy, threshold = SWIPE_THRESHOLD) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < threshold || ax === ay) return null;
  if (ax > ay) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

/**
 * @param {HTMLElement} surface поверхность для жестов
 * @param {(direction: string) => void} onDirection
 * @param {object} [options]
 * @param {number} [options.threshold]
 * @param {string} [options.exclude] селектор элементов, на которых жест не
 *   начинается (кнопки крестовины обрабатываются отдельно)
 * @returns {() => void} отписка
 */
export function bindSwipe(surface, onDirection, { threshold = SWIPE_THRESHOLD, exclude = 'button' } = {}) {
  /** Палец, который ведёт жест; второй палец игнорируется. */
  let pointerId = null;
  let anchorX = 0;
  let anchorY = 0;

  const onPointerDown = (event) => {
    if (pointerId !== null || !event.isPrimary || event.button !== 0) return;
    if (exclude && event.target?.closest?.(exclude)) return;
    pointerId = event.pointerId;
    anchorX = event.clientX;
    anchorY = event.clientY;
    // Захват: движения приходят, даже если палец ушёл за край поверхности.
    try {
      surface.setPointerCapture?.(pointerId);
    } catch {
      // указатель уже отпущен — не страшно
    }
  };

  const onPointerMove = (event) => {
    if (event.pointerId !== pointerId) return;
    const direction = swipeDirection(event.clientX - anchorX, event.clientY - anchorY, threshold);
    if (!direction) return;
    anchorX = event.clientX;
    anchorY = event.clientY;
    onDirection(direction);
  };

  const onPointerEnd = (event) => {
    if (event.pointerId === pointerId) pointerId = null;
  };

  const listeners = [
    ['pointerdown', onPointerDown],
    ['pointermove', onPointerMove],
    ['pointerup', onPointerEnd],
    ['pointercancel', onPointerEnd],
    ['lostpointercapture', onPointerEnd],
  ];
  for (const [type, listener] of listeners) surface.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of listeners) surface.removeEventListener(type, listener);
    pointerId = null;
  };
}
