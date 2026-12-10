"""Generate the original-art sprites the game uses (the nine cars in 32 directions x 6 colours, and the 30mm bullet).

Build-time only; the game never needs this at runtime. Usage (run with `python -I`):

  python -I tools/make_sprites.py --analysis-tools vatlva_analysis/tools \
      --exe disc-workspace/extracted/files/0VTL.BIN --ply disc-workspace/extracted/files/VATLVA/PLY.BIN \
      --bullet vatlva_攻略/vatlva_analysis/攻略/images/wpn_2.png --out game/sprites

--analysis-tools  folder holding vtl_vehicles.py and vtldec.py (local analysis tools, git-ignored)
--exe, --ply      the disc's main program and PLY.BIN (in-battle vehicle graphics, report 9.24)
--bullet          the 30mm bullet picture exported by the guide (2x enlarged, on a flat green background);
                  the background is keyed out and the picture halved back to its real size

Outputs, all in <out> (the one folder to replace when swapping art):
  <car>.png   one sheet per car (buggy, rally, roller, trike, bus, mbt, hover, mcannon, tkreis), 32 columns (directions: 0 = nose up, clockwise,
              11.25 degrees each) x 6 rows (original palettes 0-5)
  vulcan.png  the 30mm bullet
  index.mjs   sheet sizes and each direction's drawing offset; the game reads only this

Offsets are in sprite pixels and centre the opaque part of every direction on the origin. The original shifts both its
pictures and its hit circles off the car position by a direction-dependent amount; this game's hit circles have no such
shift, so its own anchoring is not used: the game scales the picture by the car's size (the same factor as its hit
circles) and centres it on them (game/paint.mjs).
"""
import argparse
import json
import pathlib
import sys

from PIL import Image

BULLET_BACKGROUND = (86, 110, 80)
# 遊戲裡的車代號 -> 原作的載具編號（BUGGY、RALLY、ROAD ROLLER、TRIKE、ARMED BUS、MBT、HOVER、M CANNON、T KREIS）。
VEHICLES = {'buggy': 2, 'rally': 4, 'roller': 7, 'trike': 9, 'bus': 10, 'mbt': 3, 'hover': 6, 'mcannon': 5, 'tkreis': 8}


def centred(image):
    """Offset that puts the middle of the opaque pixels (shadows are half transparent) on the origin."""
    left, top, right, bottom = image.getchannel('A').point(lambda a: 255 if a == 255 else 0).getbbox()
    return [-(left + right) / 2, -(top + bottom) / 2]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--analysis-tools', required=True)
    parser.add_argument('--exe', required=True)
    parser.add_argument('--ply', required=True)
    parser.add_argument('--bullet', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    sys.path.insert(0, str(pathlib.Path(args.analysis_tools).resolve()))
    from vtl_vehicles import Vehicle

    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    exe, ply = pathlib.Path(args.exe).read_bytes(), pathlib.Path(args.ply).read_bytes()

    entries = []
    for name, vehicle_id in VEHICLES.items():
        car = Vehicle(exe, ply, vehicle_id)
        # 姿勢 0 的 32 張（車的平常姿勢），每種配色各一排。
        frames = [[car.image(direction, color)[0] for direction in range(32)] for color in range(6)]
        # The drawing offset must not depend on the colour; check it so one table serves every row.
        offsets = [[centred(image) for image in row] for row in frames]
        assert all(row == offsets[0] for row in offsets), f'{name}: offsets differ between colours'
        cell_w = max(image.width for row in frames for image in row)
        cell_h = max(image.height for row in frames for image in row)
        sheet = Image.new('RGBA', (cell_w * 32, cell_h * 6), (0, 0, 0, 0))
        for row_index, row in enumerate(frames):
            for direction, image in enumerate(row):
                sheet.alpha_composite(image, (direction * cell_w, row_index * cell_h))
        sheet.save(out / f'{name}.png', optimize=True)
        entries += [
            f'  {name}: {{',
            f"    image: new URL('./{name}.png', import.meta.url).href,",
            f'    cell: {{ width: {cell_w}, height: {cell_h} }},',
            '    directions: 32,',
            '    colors: 6,',
            f'    offsets: {json.dumps(offsets[0])},',
            '  },',
        ]
        print(name, 'sheet', sheet.size, 'cell', (cell_w, cell_h))

    bullet = Image.open(args.bullet).convert('RGBA')
    pixels = bullet.load()
    for y in range(bullet.height):
        for x in range(bullet.width):
            if pixels[x, y][:3] == BULLET_BACKGROUND:
                pixels[x, y] = (0, 0, 0, 0)
    bullet = bullet.crop(bullet.getbbox())
    bullet = bullet.resize((max(1, bullet.width // 2), max(1, bullet.height // 2)), Image.NEAREST)
    bullet.save(out / 'vulcan.png', optimize=True)

    lines = [
        '// 由 tools/make_sprites.py 產生，請勿手改。原作圖像：9 台車各 32 方向 x 6 種配色，與 30mm 火神砲的子彈。',
        '// 方向 0 是車頭朝上，順時針每格 11.25 度；配色 0-5 是原作的 6 組調色盤。offsets 讓每個方向的圖置中（單位是圖的像素）。',
        'export const SPRITES = {',
        *entries,
        '  vulcan: {',
        "    image: new URL('./vulcan.png', import.meta.url).href,",
        f'    width: {bullet.width},',
        f'    height: {bullet.height},',
        '  },',
        '};',
        '',
    ]
    (out / 'index.mjs').write_text('\n'.join(lines), encoding='utf-8')
    print('bullet', bullet.size)


if __name__ == '__main__':
    main()
