// Свайпы → направление. Поворот срабатывает, как только палец прошёл
// порог, не дожидаясь отпускания, так что одним жестом «вниз, затем
// вправо» можно сделать два поворота подряд. Работает через Pointer Events
// (палец, перо, мышь).
//
// Чтобы браузер не забирал жест под прокрутку или масштаб, у поверхности
// должен быть touch-action: none (см. styles.css).

/** Порог свайпа в CSS-пикселях. */
export const SWIPE_THRESHOLD = 24;

/**
 * Во сколько раз движение по новой оси должно превышать движение по
 * старой, чтобы жест сменил ось. Настоящий угол даёт почти чистое движение
 * вбок, а плавная дуга большим пальцем — примерно поровну по обеим осям.
 */
export const TURN_RATIO = 2;

const AXIS = Object.freeze({ up: 'y', down: 'y', left: 'x', right: 'x' });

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
 * Распознаватель жеста по точкам пути. Чистый, без DOM.
 *
 * Направление определяется по последнему участку пути длиной в порог, а не
 * по смещению от начала жеста: так боковой снос длинного свайпа по дуге не
 * копится в ложный поворот. После поворота отсчёт идёт от «угла» —
 * проекции текущей точки на ось этого поворота. Смещение до угла можно
 * засчитать после того, как реальные точки подтвердят смену направления.
 *
 * @param {object} options
 * @param {(direction: string) => boolean | void} options.onDirection
 *   возвращает false, если направление ещё не действует и не попало
 *   в очередь — тогда жест повторит команду при продолжении движения
 * @param {number} [options.threshold]
 */
export function createSwipeTracker({ onDirection, threshold = SWIPE_THRESHOLD }) {
  /** Точки пути с последнего поворота (первая может быть «углом»). */
  let path = [];
  /** Последнее принятое в этом жесте направление — повтор не выдаём. */
  let lastDirection = null;

  /** Направление участка с учётом запаса при смене оси. */
  function classify(dx, dy, distance = threshold) {
    const direction = swipeDirection(dx, dy, distance);
    if (!direction || !lastDirection || AXIS[direction] === AXIS[lastDirection]) return direction;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    return Math.max(ax, ay) >= TURN_RATIO * Math.min(ax, ay) ? direction : null;
  }

  return {
    start(x, y) {
      path = [{ x, y }];
      lastDirection = null;
    },

    move(x, y) {
      if (path.length === 0) return;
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
      // Более ранние точки уже никогда не понадобятся.
      path = path.slice(start);
      const origin = path[0];
      const direction = classify(x - origin.x, y - origin.y);
      if (!direction || direction === lastDirection) return;
      if (origin.projected) {
        // Проекция дополняет расстояние. Для подтверждения угла нужно
        // пройти по новой оси хотя бы половину порога от реальной точки.
        const firstPoint = path[1];
        if (classify(x - firstPoint.x, y - firstPoint.y, threshold / 2) !== direction) return;
      }
      // Не принята — точки остаются, и следующее движение повторит попытку.
      if (onDirection(direction) === false) return;

      lastDirection = direction;
      const corner = AXIS[direction] === 'y' ? { x: origin.x, y } : { x, y: origin.y };
      path = [{ ...corner, projected: true }, { x, y }];
    },

    end() {
      path = [];
    },
  };
}

/**
 * @param {HTMLElement} surface поверхность для жестов
 * @param {(direction: string) => boolean | void} onDirection см. createSwipeTracker
 * @param {object} [options]
 * @param {number} [options.threshold]
 * @param {string} [options.exclude] селектор элементов, на которых жест не
 *   начинается (кнопки крестовины обрабатываются отдельно)
 * @returns {() => void} отписка
 */
export function bindSwipe(surface, onDirection, { threshold = SWIPE_THRESHOLD, exclude = 'button' } = {}) {
  const tracker = createSwipeTracker({ onDirection, threshold });
  /** Палец, который ведёт жест; второй палец игнорируется. */
  let pointerId = null;

  const onPointerDown = (event) => {
    if (pointerId !== null || !event.isPrimary || event.button !== 0) return;
    if (exclude && event.target?.closest?.(exclude)) return;
    pointerId = event.pointerId;
    tracker.start(event.clientX, event.clientY);
    // Захват: движения приходят, даже если палец ушёл за край поверхности.
    try {
      surface.setPointerCapture?.(pointerId);
    } catch {
      // указатель уже отпущен — не страшно
    }
  };

  const onPointerMove = (event) => {
    if (event.pointerId !== pointerId) return;
    // Браузер склеивает быстрые движения в одно событие; промежуточные
    // точки (где они есть) точнее передают форму жеста.
    const coalesced = event.getCoalescedEvents?.() ?? [];
    const points = coalesced.length > 0 ? coalesced : [event];
    for (const point of points) tracker.move(point.clientX, point.clientY);
  };

  const onPointerEnd = (event) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    tracker.end();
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
    tracker.end();
  };
}
