"""Generate one arena's background image and data module for the game from the original disc data.

Build-time only; the game never needs this at runtime. Usage (run with `python -I`):

  python -I tools/make_arena.py --analysis-tools vatlva_analysis/tools \
      --map-bin disc-workspace/extracted/files/VATLVA/MAP.BIN \
      --id wasteland --name 荒野 --map-sector 185 --tile-sector 0 --spawn 376 440 --out game/arenas

--analysis-tools  folder holding vtl_map_terrain.py and vtldec.py (local analysis tools, git-ignored)
--spawn           original 1P spawn (x z) in the original game's coordinates; converted to ours with
                  x + 12, z + 4 (world coordinates = image pixels)
Outputs <out>/<id>.png (256-colour palette PNG) and <out>/<id>.mjs (id, name, size, terrain grid, spawn).
Terrain grid: 128 rows of 128 characters, one base-32 character (0-9a-v) per 8x8 cell = attribute & 31.
Terrain 0 and 1 block cars, shots and mines; everything else is floor.
"""
import argparse
import pathlib
import sys

import numpy as np
from PIL import Image

DIGITS = '0123456789abcdefghijklmnopqrstuv'
ORIGINAL_TO_WORLD = (12, 4)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--analysis-tools', required=True)
    parser.add_argument('--map-bin', required=True)
    parser.add_argument('--id', required=True)
    parser.add_argument('--name', required=True)
    parser.add_argument('--map-sector', type=int, required=True)
    parser.add_argument('--tile-sector', type=int, required=True)
    parser.add_argument('--spawn', type=float, nargs=2, required=True, metavar=('X', 'Z'))
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    sys.path.insert(0, str(pathlib.Path(args.analysis_tools).resolve()))
    from vtl_map_terrain import load

    rgb, terrain = load(pathlib.Path(args.map_bin).read_bytes(), args.map_sector, args.tile_sector)
    assert rgb.shape == (1024, 1024, 3) and terrain.shape == (128, 128)
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    image = Image.fromarray(rgb).quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    image.save(out / f'{args.id}.png', optimize=True)

    rows = [''.join(DIGITS[int(value)] for value in row) for row in terrain]
    spawn = [round(args.spawn[0] + ORIGINAL_TO_WORLD[0]), round(args.spawn[1] + ORIGINAL_TO_WORLD[1])]
    lines = [
        f'// 由 tools/make_arena.py 產生，請勿手改。地形格表：128 列 x 128 欄，每格 8 像素；',
        f'// 一個字元（0-9a-v）代表一格的地形種類（0 與 1 擋車、子彈與地雷，其餘是地板）。',
        f'export const {args.id.upper()} = {{',
        f"  id: '{args.id}',",
        f"  name: '{args.name}',",
        '  size: 1024,',
        f"  image: new URL('./{args.id}.png', import.meta.url).href,",
        f'  spawn: {{ x: {spawn[0]}, y: {spawn[1]} }},',
        '  terrain: [',
        *[f"    '{row}'," for row in rows],
        "  ].join(''),",
        '};',
        '',
    ]
    (out / f'{args.id}.mjs').write_text('\n'.join(lines), encoding='utf-8', newline='\n')
    counts = {DIGITS[t]: int((terrain == t).sum()) for t in np.unique(terrain)}
    print(f'{args.id}: png {(out / (args.id + ".png")).stat().st_size} bytes, spawn {spawn}, terrain cells {counts}')


if __name__ == '__main__':
    main()
