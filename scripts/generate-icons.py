#!/usr/bin/env python3
"""生成 Strava Panel 全平台应用图标 — 极简方案 6（橙底四角取景 + 运动轨迹）.

设计语言（与 www/favicon.svg、面板 header logo 同源）：
  - 活力橙渐变圆角底板（#FF7A3D -> #F24400，22% 圆角，四角透明）
  - 极简四角取景括号（半透高光白，圆角拐角）
  - 加粗纯白运动轨迹弧线 + 翡翠绿起点圆点（#10B981 + 白描边）

用法：python3 scripts/generate-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent

ORANGE_TOP = (255, 122, 61)
ORANGE_BOT = (242, 68, 0)
GREEN = (16, 185, 129, 255)
WHITE = (255, 255, 255, 255)
BRACKET_WHITE = (255, 255, 255, 174)
TRANSPARENT = (0, 0, 0, 0)
CORNER_RATIO = 0.22


def _lerp(c1, c2, t):
    return tuple(round(a + (b - a) * t) for a, b in zip(c1, c2))


def _cubic_bezier(p0, p1, p2, p3, steps=72):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        u = 1.0 - t
        x = (u**3) * p0[0] + 3 * (u**2) * t * p1[0] + 3 * u * (t**2) * p2[0] + (t**3) * p3[0]
        y = (u**3) * p0[1] + 3 * (u**2) * t * p1[1] + 3 * u * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def _quad_bezier(p0, p1, p2, steps=24):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        u = 1.0 - t
        x = (u**2) * p0[0] + 2 * u * t * p1[0] + (t**2) * p2[0]
        y = (u**2) * p0[1] + 2 * u * t * p1[1] + (t**2) * p2[1]
        pts.append((x, y))
    return pts


def _draw_thick_polyline(layer: Image.Image, pts, width: float, color):
    d = ImageDraw.Draw(layer)
    r = width / 2.0
    for i in range(len(pts) - 1):
        d.line([pts[i], pts[i + 1]], fill=color, width=round(width))
    for x, y in pts:
        d.ellipse([x - r, y - r, x + r, y + r], fill=color)


def _draw_orange_squircle_bg(sz: int) -> Image.Image:
    bg = Image.new("RGBA", (sz, sz), TRANSPARENT)
    g = 128
    grad = Image.new("RGBA", (g, g))
    px = grad.load()
    for y in range(g):
        for x in range(g):
            t = (x + y) / (2.0 * (g - 1))
            px[x, y] = (*_lerp(ORANGE_TOP, ORANGE_BOT, t), 255)
    bg_grad = grad.resize((sz, sz), Image.BILINEAR)

    mask = Image.new("L", (sz, sz), 0)
    md = ImageDraw.Draw(mask)
    radius = round(sz * CORNER_RATIO)
    md.rounded_rectangle([0, 0, sz - 1, sz - 1], radius=radius, fill=255)
    bg.paste(bg_grad, (0, 0), mask)
    return bg


def draw_icon(size: int = 512) -> Image.Image:
    """绘制 size×size 方案 6 极简图标（2048px 超采样抗锯齿）."""
    ss = max(1024, size * 2)
    sc = ss / 200.0
    S = lambda x, y: (x * sc, y * sc)

    canvas = _draw_orange_squircle_bg(ss)

    # 1) 四角取景括号（半透明白色，圆角）
    brackets_layer = Image.new("RGBA", (ss, ss), TRANSPARENT)
    bw = 11.5 * sc
    corners = [
        # 左上
        [S(38, 66), S(38, 48)] + _quad_bezier(S(38, 48), S(38, 38), S(48, 38))[1:] + [S(66, 38)],
        # 右上
        [S(134, 38), S(152, 38)] + _quad_bezier(S(152, 38), S(162, 38), S(162, 48))[1:] + [S(162, 66)],
        # 右下
        [S(162, 134), S(162, 152)] + _quad_bezier(S(162, 152), S(162, 162), S(152, 162))[1:] + [S(134, 162)],
        # 左下
        [S(66, 162), S(48, 162)] + _quad_bezier(S(48, 162), S(38, 162), S(38, 152))[1:] + [S(38, 134)],
    ]
    for pts in corners:
        _draw_thick_polyline(brackets_layer, pts, bw, BRACKET_WHITE)
    canvas = Image.alpha_composite(canvas, brackets_layer)

    # 2) 加粗纯白运动轨迹弧线
    route_layer = Image.new("RGBA", (ss, ss), TRANSPARENT)
    c1 = _cubic_bezier(S(54, 126), S(72, 86), S(94, 112), S(112, 78))
    c2 = _cubic_bezier(S(112, 78), S(124, 56), S(138, 64), S(148, 82))
    _draw_thick_polyline(route_layer, c1 + c2[1:], 16.5 * sc, WHITE)

    # 3) 翡翠绿起点圆点（带白外环）
    rd = ImageDraw.Draw(route_layer)
    sx, sy = S(54, 126)
    r_out = 14.5 * sc
    r_in = 10.5 * sc
    rd.ellipse([sx - r_out, sy - r_out, sx + r_out, sy + r_out], fill=WHITE)
    rd.ellipse([sx - r_in, sy - r_in, sx + r_in, sy + r_in], fill=GREEN)

    canvas = Image.alpha_composite(canvas, route_layer)
    return canvas.resize((size, size), Image.LANCZOS)


def save_ico(img: Image.Image, path: Path):
    """多尺寸 ico（含 16/24/32/48/64/128/256）."""
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, format="ICO", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
    print("saved", path.relative_to(ROOT))


def save_png(img: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)
    print("saved", path.relative_to(ROOT), img.size[0])


def main():
    master = draw_icon(512)

    for s, rel in [
        (64, "fnos-packaging/ICON.PNG"),
        (256, "fnos-packaging/ICON_256.PNG"),
        (64, "fnos-packaging/app/ui/images/icon_64.png"),
        (128, "fnos-packaging/app/ui/images/icon_128.png"),
        (256, "fnos-packaging/app/ui/images/icon_256.png"),
    ]:
        save_png(master.resize((s, s), Image.LANCZOS), ROOT / rel)

    save_png(master, ROOT / "desktop" / "icon.png")
    save_ico(master, ROOT / "desktop" / "icon.ico")
    save_png(master.resize((64, 64), Image.LANCZOS), ROOT / "cli" / "src" / "tray" / "icon.png")
    save_ico(master, ROOT / "cli" / "src" / "tray" / "icon.ico")


if __name__ == "__main__":
    main()
