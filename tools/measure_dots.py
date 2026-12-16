"""Проверяет, что все LCD-точки на скриншоте одинакового размера и стоят
на одной сетке (нет растяжения/размытия canvas при дробном devicePixelRatio).

Использование:
    python tools/measure_dots.py screenshot.png
    python tools/measure_dots.py --ink screenshot.png   # только счётчик «чернил»

Скриншот можно снять headless-браузером на Chromium, например:
    msedge --headless=new --force-device-scale-factor=2.625 \
        --window-size=547,900 --virtual-time-budget=2500 \
        --screenshot=shot.png http://127.0.0.1:8000/
(минимальная ширина окна в headless-режиме ~480 CSS px).

Печатает РОВНО/НЕРОВНО и гистограммы ширин точек и их «фаз» по сетке
отдельно по горизонтали и вертикали. Без зависимостей: PNG разбирается
через zlib.
"""
import struct
import sys
import zlib
from collections import Counter


def read_png(path):
    data = open(path, 'rb').read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n', 'not a PNG'
    pos, idat = 8, b''
    while pos < len(data):
        length, kind = struct.unpack('>I4s', data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        if kind == b'IHDR':
            width, height, depth, color = struct.unpack('>IIBB', body[:10])
            assert depth == 8 and color in (2, 6), f'unsupported PNG: depth {depth}, color {color}'
            bpp = 4 if color == 6 else 3
        elif kind == b'IDAT':
            idat += body
        pos += 12 + length
    raw = zlib.decompress(idat)
    stride = width * bpp
    rows, prev, i = [], bytearray(stride), 0
    for _ in range(height):
        ftype, line = raw[i], bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x - bpp] if x >= bpp else 0
            if ftype == 1:
                line[x] = (line[x] + a) & 0xFF
            elif ftype == 2:
                line[x] = (line[x] + b) & 0xFF
            elif ftype == 3:
                line[x] = (line[x] + (a + b) // 2) & 0xFF
            elif ftype == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[x] = (line[x] + pred) & 0xFF
        rows.append([tuple(line[x:x + 3]) for x in range(0, stride, bpp)])
        prev = line
    return width, height, rows


def is_ink(px):
    # Чернила LCD (35, 44, 24): тёмные и заметно «зелёные» (G − B > 12),
    # в отличие от фона страницы (27, 32, 29) и корпуса (45, 53, 48).
    r, g, b = px
    return r < 70 and g - b > 12


def runs(row):
    """Отрезки пикселей-чернил: [(start, length), ...]."""
    out, start = [], None
    for x, px in enumerate(row + [(255, 255, 255)]):
        ink = is_ink(px)
        if ink and start is None:
            start = x
        elif not ink and start is not None:
            out.append((start, x - start))
            start = None
    return out


def main():
    args = sys.argv[1:]
    ink_only = '--ink' in args
    args = [a for a in args if a != '--ink']
    if len(args) != 1:
        print('использование: python tools/measure_dots.py [--ink] screenshot.png')
        sys.exit(64)
    _, _, rows = read_png(args[0])
    if ink_only:
        # Только посчитать пиксели «чернил» — для мелких масштабов, где точки
        # без зазора и сетку не измерить.
        print(f'ЧЕРНИЛ: {sum(is_ink(px) for row in rows for px in row)}')
        return
    # Шаг сетки берём по самой «плотной» строке (граница рамки).
    counts = [len(runs(r)) for r in rows]
    border = runs(rows[counts.index(max(counts))])
    if len(border) < 2:
        print('НЕЛЬЗЯ ИЗМЕРИТЬ: на снимке нет LCD-точек (экран скрыт или не отрисован)')
        sys.exit(2)
    step = Counter(b[0] - a[0] for a, b in zip(border, border[1:])).most_common(1)[0][0]
    # Проверяем ВСЕ точки кадра: на этих масштабах между точками есть зазор,
    # поэтому каждый отрезок чернил — ровно одна точка.
    # То же по столбцам — проверка по вертикали.
    report, ok = [], True
    for name, lines in (('гориз.', rows), ('верт.', [list(c) for c in zip(*rows)])):
        widths, phases = Counter(), Counter()
        for line in lines:
            for x, length in runs(line):
                widths[length] += 1
                phases[x % step] += 1
        ok = ok and len(widths) == 1 and len(phases) == 1
        report.append(f'{name} ширины {dict(sorted(widths.items()))} фазы {len(phases)}')
    print(('РОВНО' if ok else 'НЕРОВНО') + f': шаг {step}; ' + '; '.join(report))


main()
