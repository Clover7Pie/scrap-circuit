"""Generate the original-art sprites the game uses: the nine cars (32 directions x 6 colours), the main cannons and
tank turrets that sit on them, the bullet, the shell, the beams, the melee weapons, the things dropped on the
field and the explosions.

Build-time only; the game never needs this at runtime. Usage (run with `python -I`):

  python -I tools/make_sprites.py --analysis-tools vatlva_analysis/tools \
      --exe disc-workspace/extracted/files/0VTL.BIN --ply disc-workspace/extracted/files/VATLVA/PLY.BIN \
      --exwpn disc-workspace/extracted/files/VATLVA/EXWPN.BIN \
      --images vatlva_攻略/vatlva_analysis/攻略/images --out game/sprites

--analysis-tools  folder holding vtl_vehicles.py, vtl_cannons.py and vtldec.py (local analysis tools, git-ignored)
--exe, --ply      the disc's main program and PLY.BIN (in-battle vehicle graphics, report 9.24)
--exwpn           EXWPN.BIN (main cannons and tank turrets, report 9.25)
--images          the pictures exported by the guide (2x enlarged, on a flat green background); the background is
                  keyed out and the picture halved back to its real size

Outputs, all in <out> (the one folder to replace when swapping art):
  <car>.png     one sheet per car (buggy, rally, roller, trike, bus, mbt, hover, mcannon, tkreis), 32 columns
                (directions: 0 = nose up, clockwise, 11.25 degrees each) x 6 rows (original palettes 0-5)
  <weapon>.png  one sheet per main cannon, 32 columns; tank turrets (T) have 6 rows because they take the car's palette
  vulcan.png    the bullet of the 30mm cannon, the 20mm chain gun and the shotgun (the guide's pictures are identical)
  shell.png     the shell of the 88 - 155mm cannons (identical too), pointing up
  <weapon>Shot.png  what each weapon puts on the field, as the guide pictures it (the pile points down,
                everything else up; the three wave guns share one ball)
  burn.png      the flames shown on a car that is on fire
  <weapon>Drop.png  the bomb or warhead released by the two upward-fired missiles
  blast<level><air|ground>.png  the largest frame of each explosion; levels 2 and 3 share their animation
  index.mjs     sheet sizes and each direction's drawing offset; the game reads only this

Offsets are in sprite pixels and centre the opaque part of every direction on the origin. The original shifts both its
pictures and its hit circles off the car position by a direction-dependent amount; this game's hit circles have no such
shift, so its own anchoring is not used: the game scales the picture by the car's size (the same factor as its hit
circles) and centres it on them (game/paint.mjs).

A cannon is placed like the original places it: each car's `mount` is the cannon's position for every hull direction
(relative to the centred hull picture), and the cannon's own offsets are relative to that point.
"""
import argparse
import json
import pathlib
import struct
import sys

from PIL import Image

BULLET_BACKGROUND = (86, 110, 80)
# 遊戲裡的車代號 -> 原作的載具編號（BUGGY、RALLY、ROAD ROLLER、TRIKE、ARMED BUS、MBT、HOVER、M CANNON、T KREIS）。
VEHICLES = {'buggy': 2, 'rally': 4, 'roller': 7, 'trike': 9, 'bus': 10, 'mbt': 3, 'hover': 6, 'mcannon': 5, 'tkreis': 8}
# 主砲代號 -> 原作的主砲零件編號。45 起是戰車砲塔（T），顏色跟著車身。
CANNONS = {'ap88': 30, 'he88': 31, 'ap105': 35, 'he105': 36, 'ap125': 40, 'he125': 41,
           'apt120': 45, 'het120': 46, 'apt140': 47, 'het155': 48,
           'neutron': 34, 'waveMid': 39, 'waveLarge': 44, 'waveT': 51,
           'albatrossEx': 32, 'clusterA': 33, 'clusterB': 37, 'blackhole': 38, 'parachute': 42, 'gorgon': 43, 'clusterT': 49, 'godbird': 50}
# 光束與近戰武器放到場上的圖：遊戲的武器代號 -> 攻略圖的零件編號。
SHOTS = {'pilebunker': 1, 'laserSpear': 12, 'buzzsaw': 13, 'laserVulcan': 14, 'triLaser': 15, 'particleGun': 16,
         'waveSmall': 24, 'plasma': 25, 'tractor': 26, 'changeLaser': 27, 'laserBlade': 28, 'neutron': 34,
         'waveMid': 39, 'waveLarge': 44, 'waveT': 51,
         'firebird': 20, 'seagull': 21, 'albatross': 29, 'albatrossEx': 32, 'clusterA': 33, 'clusterB': 37, 'gorgon': 43, 'clusterT': 49,
         'bomb1lb': 4, 'flameBomb': 5, 'timeBomb': 6, 'mine': 7, 'moveMine': 8, 'reactionBomb': 9, 'oil': 10, 'smoke': 11,
         'fireGun': 17, 'napalm': 18, 'remoteBomb': 22, 'homingMine': 23, 'blackhole': 38}
# 往上射的兩種飛彈，攻略圖是「母彈、放出來的子彈」左右並排：左邊那張存成 <代號>Shot，右邊存成 <代號>Drop。
PAIRS = {'parachute': 42, 'godbird': 50}


def centred(image):
    """Offset that puts the middle of the opaque pixels (shadows are half transparent) on the origin."""
    left, top, right, bottom = image.getchannel('A').point(lambda a: 255 if a == 255 else 0).getbbox()
    return [-(left + right) / 2, -(top + bottom) / 2]


def keyed(path):
    """A guide picture without its background, halved back to its real size and trimmed."""
    image = Image.open(path).convert('RGBA')
    image = image.resize((image.width // 2, image.height // 2), Image.NEAREST)
    pixels = image.load()
    for y in range(image.height):
        for x in range(image.width):
            if pixels[x, y][:3] == BULLET_BACKGROUND:
                pixels[x, y] = (0, 0, 0, 0)
    return image.crop(image.getbbox())


def split_pair(image):
    """The two pictures of a guide image, separated by the first fully transparent column."""
    alpha = image.getchannel('A')
    columns = [alpha.crop((x, 0, x + 1, image.height)).getbbox() is not None for x in range(image.width)]
    gap = columns.index(False)
    right = gap + columns[gap:].index(True)
    halves = (image.crop((0, 0, gap, image.height)), image.crop((right, 0, image.width, image.height)))
    return [half.crop(half.getbbox()) for half in halves]


def rows_sheet(rows):
    """Pastes rows of equally many pictures into a grid of cells as large as the largest picture."""
    cell_w = max(image.width for row in rows for image in row)
    cell_h = max(image.height for row in rows for image in row)
    sheet = Image.new('RGBA', (cell_w * len(rows[0]), cell_h * len(rows)), (0, 0, 0, 0))
    for row_index, row in enumerate(rows):
        for column, image in enumerate(row):
            sheet.alpha_composite(image, (column * cell_w, row_index * cell_h))
    return sheet, cell_w, cell_h


def sheet_entry(name, cell_w, cell_h, colors, offsets, mount=None):
    return [
        f'  {name}: {{',
        f"    image: new URL('./{name}.png', import.meta.url).href,",
        f'    cell: {{ width: {cell_w}, height: {cell_h} }},',
        '    directions: 32,',
        f'    colors: {colors},',
        f'    offsets: {json.dumps(offsets)},',
        *([f'    mount: {json.dumps(mount)},'] if mount else []),
        '  },',
    ]


def picture_entry(name, image):
    return [
        f'  {name}: {{',
        f"    image: new URL('./{name}.png', import.meta.url).href,",
        f'    width: {image.width},',
        f'    height: {image.height},',
        '  },',
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--analysis-tools', required=True)
    parser.add_argument('--exe', required=True)
    parser.add_argument('--ply', required=True)
    parser.add_argument('--exwpn', required=True)
    parser.add_argument('--images', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    sys.path.insert(0, str(pathlib.Path(args.analysis_tools).resolve()))
    from vtl_vehicles import Vehicle
    from vtl_cannons import Cannon, flatten
    from vtldec import decode8

    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    exe, ply = pathlib.Path(args.exe).read_bytes(), pathlib.Path(args.ply).read_bytes()
    exwpn = pathlib.Path(args.exwpn).read_bytes()
    images = pathlib.Path(args.images)

    entries = []
    for name, vehicle_id in VEHICLES.items():
        car = Vehicle(exe, ply, vehicle_id)
        # 姿勢 0 的 32 張（車的平常姿勢），每種配色各一排。
        drawn = [[car.image(direction, color) for direction in range(32)] for color in range(6)]
        frames = [[picture[0] for picture in row] for row in drawn]
        # The drawing offset must not depend on the colour; check it so one table serves every row.
        offsets = [[centred(image) for image in row] for row in frames]
        assert all(row == offsets[0] for row in offsets), f'{name}: offsets differ between colours'
        # 主砲掛載點：原作把主砲畫在「車的位置＋這個方向車身的掛載偏移」。這裡改成相對置中後的車身圖。
        stream = (struct.unpack_from('>I', exe, 0x0607193C + 8 * (vehicle_id - 1) - 0x06010000)[0] >> 19) * 2048
        raw = decode8(ply, stream)[0]
        table = raw[struct.unpack_from('>I', raw, 4)[0]:]
        mount = []
        for direction, (_, left, top) in enumerate(drawn[0]):
            dx, dy = struct.unpack_from('bb', table, 2 * direction)
            mount.append([offsets[0][direction][0] - left + dx, offsets[0][direction][1] - top + dy])
        sheet, cell_w, cell_h = rows_sheet(frames)
        sheet.save(out / f'{name}.png', optimize=True)
        entries += sheet_entry(name, cell_w, cell_h, 6, offsets[0], mount)
        print(name, 'sheet', sheet.size, 'cell', (cell_w, cell_h))

    mbt = Vehicle(exe, ply, VEHICLES['mbt'])
    for name, part in CANNONS.items():
        cannon = Cannon(exe, exwpn, part)
        # 戰車砲塔（只有主力戰車裝得上）用車身的 6 組調色盤，其他主砲只有一種顏色。
        palettes = [mbt.palette(color) for color in range(6)] if cannon.flags & 1 else [None]
        drawn = [[flatten(cannon.image(direction, palette)) for direction in range(32)] for palette in palettes]
        offsets = [[[left, top] for _, left, top in row] for row in drawn]
        assert all(row == offsets[0] for row in offsets), f'{name}: offsets differ between colours'
        sheet, cell_w, cell_h = rows_sheet([[picture[0] for picture in row] for row in drawn])
        sheet.save(out / f'{name}.png', optimize=True)
        entries += sheet_entry(name, cell_w, cell_h, len(palettes), offsets[0])
        print(name, 'sheet', sheet.size, 'cell', (cell_w, cell_h))

    pictures = {'vulcan': 'wpn_2', 'shell': 'wpn_30', 'burn': 'hit_burn', **{f'{key}Shot': f'wpn_{part}' for key, part in SHOTS.items()}}
    for level in range(3):
        for kind in ('air', 'ground'):
            pictures[f'blast{level}{kind}'] = f'expl_{level}_{kind}'
    pictures = {name: keyed(images / f'{source}.png') for name, source in pictures.items()}
    for key, part in PAIRS.items():
        pictures[f'{key}Shot'], pictures[f'{key}Drop'] = split_pair(keyed(images / f'wpn_{part}.png'))
    for name, image in pictures.items():
        image.save(out / f'{name}.png', optimize=True)
        entries += picture_entry(name, image)
        print(name, image.size)

    lines = [
        '// 由 tools/make_sprites.py 產生，請勿手改。原作圖像：9 台車（32 方向 x 6 種配色）、主砲與戰車砲塔、子彈、砲彈、光束與近戰武器、',
        '// 放到場上的東西、爆炸。',
        '// 方向 0 是車頭朝上，順時針每格 11.25 度；配色 0-5 是原作的 6 組調色盤。偏移與掛載點的單位都是圖的像素：',
        '// 車身 offsets 讓每個方向的圖置中，mount 是主砲在這個車身方向的位置，主砲的 offsets 相對於 mount。',
        'export const SPRITES = {',
        *entries,
        '};',
        '',
    ]
    (out / 'index.mjs').write_text('\n'.join(lines), encoding='utf-8')


if __name__ == '__main__':
    main()
