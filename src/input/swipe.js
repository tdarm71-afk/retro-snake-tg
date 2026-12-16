// Свайпы → направление. Поворот срабатывает, как только палец прошёл
// порог, не дожидаясь отпускания, так что одним жестом «вправо, затем
// вниз» можно сделать два поворота подряд. Работает через Pointer Events
// (палец, перо, мышь).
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
  /**
   * Точки пути с последнего поворота. Направление определяется по
   * последнему участку пути длиной в порог, а не по смещению от начала:
   *  - в скруглённом углу L-жеста движение вбок не теряется (последний
   *    участок уже идёт вбок);
   *  - при длинном свайпе по дуге (большой палец) боковой снос не
   *    накапливается в ложный поворот (последний участок идёт прямо).
   */
  let path = [];
  /** Последнее выданное в этом жесте направление — повтор не выдаём. */
  let lastDirection = null;

  const onPointerDown = (event) => {
    if (pointerId !== null || !event.isPrimary || event.button !== 0) return;
    if (exclude && event.target?.closest?.(exclude)) return;
    pointerId = event.pointerId;
    path = [{ x: event.clientX, y: event.clientY }];
    lastDirection = null;
    // Захват: движения приходят, даже если палец ушёл за край поверхности.
    try {
      surface.setPointerCapture?.(pointerId);
    } catch {
      // указатель уже отпущен — не страшно
    }
  };

  const onPointerMove = (event) => {
    if (event.pointerId !== pointerId) return;
    const x = event.clientX;
    const y = event.clientY;
    path.push({ x, y });

    // Самая поздняя точка, от которой до текущей не меньше порога.
    let start = -1;
    for (let i = path.length - 2; i >= 0; i -= 1) {
      if (Math.max(Math.abs(x - path[i].x), Math.abs(y - path[i].y)) >= threshold) {
        start = i;
        break;
      }
    }
    if (start < 0) return;
    const direction = swipeDirection(x - path[start].x, y - path[start].y, threshold);
    // Более ранние точки уже никогда не понадобятся.
    path = path.slice(start);
    if (!direction || direction === lastDirection) return;
    lastDirection = direction;
    // Следующий поворот — только после нового участка длиной в порог.
    path = [{ x, y }];
    onDirection(direction);
  };

  const onPointerEnd = (event) => {
    if (event.pointerId === pointerId) {
      pointerId = null;
      path = [];
    }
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
    path = [];
  };
}
