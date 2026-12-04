"""Prepare the forest's shared RGBA8 atlas and self-contained glTF model offline."""
import json
import struct
import zlib


def png_chunk(kind, data):
    return (struct.pack('>I', len(data)) + kind + data
            + struct.pack('>I', zlib.crc32(kind + data)))


def encode_rgba(width, height, pixels):
    stride = width * 4
    rows = b''.join(b'\0' + pixels[y:y + stride] for y in range(0, len(pixels), stride))
    header = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + png_chunk(b'IHDR', header)
            + png_chunk(b'IDAT', zlib.compress(rows, 9)) + png_chunk(b'IEND', b''))


def paeth(left, above, corner):
    prediction = left + above - corner
    dl, da, dc = (abs(prediction - n) for n in (left, above, corner))
    if dl <= da and dl <= dc:
        return left
    return above if da <= dc else corner


def decode_rgba(png):
    # The supplied common atlas is a non-interlaced, 8-bit RGBA PNG.
    width, height, *mode = struct.unpack_from('>IIBBBBB', png, 16)
    if png[:8] != b'\x89PNG\r\n\x1a\n' or mode != [8, 6, 0, 0, 0]:
        raise ValueError('common atlas must be a non-interlaced RGBA8 PNG')
    compressed = bytearray()
    cursor = 8
    while cursor < len(png):
        size, kind = struct.unpack_from('>I4s', png, cursor)
        if kind == b'IDAT':
            compressed.extend(png[cursor + 8:cursor + 8 + size])
        cursor += size + 12
    raw = zlib.decompress(compressed)
    stride = width * 4
    if len(raw) != height * (stride + 1):
        raise ValueError('incomplete common atlas')
    pixels = bytearray()
    previous = bytes(stride)
    for start in range(0, len(raw), stride + 1):
        mode = raw[start]
        row = bytearray(raw[start + 1:start + 1 + stride])
        if mode > 4:
            raise ValueError(f'unknown PNG filter {mode}')
        if mode:
            for x in range(stride):
                left = row[x - 4] if x >= 4 else 0
                if mode == 1:
                    prediction = left
                elif mode == 2:
                    prediction = previous[x]
                elif mode == 3:
                    prediction = (left + previous[x]) // 2
                else:
                    prediction = paeth(left, previous[x], previous[x - 4] if x >= 4 else 0)
                row[x] = (row[x] + prediction) & 255
        pixels.extend(row)
        previous = row
    return width, height, pixels


def sanitize_atlas(png, metadata, forbidden):
    atlas = json.loads(metadata)
    width, height, source = decode_rgba(png)
    if (width, height) != (atlas['w'], atlas['h']):
        raise ValueError('common atlas metadata and PNG sizes differ')
    for name in forbidden:
        del atlas['sprites'][name]
    # Preserve the original coordinates and pixels of every permitted sprite.
    pixels = bytearray(len(source))
    for rect in atlas['sprites'].values():
        x, y, w, h = (rect[k] for k in ('x', 'y', 'w', 'h'))
        if min(x, y) < 0 or min(w, h) <= 0 or x + w > width or y + h > height:
            raise ValueError(f'invalid atlas rectangle {rect}')
        for row in range(y, y + h):
            start = (row * width + x) * 4
            end = start + w * 4
            pixels[start:end] = source[start:end]
    return encode_rgba(width, height, pixels), json.dumps(atlas, indent=2).encode() + b'\n'


# Original angular marks for the four replaceable stone tablet textures.
RUNES = (
    ('...#...', '..###..', '...#...', '.#####.', '...#...', '###.###', '...#...'),
    ('#.....#', '.#...#.', '..#.#..', '...#...', '.#.#.#.', '..###..', '...#...'),
    ('...#...', '..#.#..', '.#...#.', '#..#..#', '...#...', '..#.#..', '.#...#.'),
    ('...#...', '.#.#.#.', '..###..', '...#...', '..###..', '.#...#.', '#.....#'),
)


def rune_texture(pattern):
    width, height = 32, 48
    pixels = bytearray(bytes((36, 55, 57, 255)) * (width * height))
    for row, marks in enumerate(pattern):
        for col, mark in enumerate(marks):
            if mark == '#':
                for y in range(10 + row * 4, 14 + row * 4):
                    start = (y * width + 2 + col * 4) * 4
                    pixels[start:start + 16] = bytes((120, 228, 207, 255)) * 4
    return encode_rgba(width, height, pixels)


def sanitize_altar(glb):
    magic, version, length, json_size, kind = struct.unpack_from('<4sIII4s', glb)
    if (magic, version, length, kind) != (b'glTF', 2, len(glb), b'JSON'):
        raise ValueError('expected a glTF 2.0 binary altar')
    model = json.loads(glb[20:20 + json_size])
    bin_size, bin_kind = struct.unpack_from('<I4s', glb, 20 + json_size)
    original = glb[28 + json_size:]
    if bin_kind != b'BIN\0' or len(original) != bin_size or len(model['buffers']) != 1:
        raise ValueError('expected one embedded altar buffer')
    materials = [m for m in model['materials'] if m['name'].startswith('unown_')]
    if len(materials) != len(RUNES):
        raise ValueError('expected four altar glyph materials')
    replacement = {}
    for index, (material, pattern) in enumerate(zip(materials, RUNES), 1):
        texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
        image = model['images'][model['textures'][texture]['source']]
        material['name'] = image['name'] = f'forest_rune_{index}'
        replacement[image['bufferView']] = rune_texture(pattern)
    # Repack the buffer so that no superseded image bytes survive in the GLB.
    new_bin = bytearray()
    for index, view in enumerate(model['bufferViews']):
        offset, size = view.get('byteOffset', 0), view['byteLength']
        if view['buffer'] != 0 or offset + size > len(original):
            raise ValueError('invalid altar bufferView')
        payload = replacement.get(index, original[offset:offset + size])
        new_bin.extend(b'\0' * (-len(new_bin) % 4))
        view['byteOffset'], view['byteLength'] = len(new_bin), len(payload)
        new_bin.extend(payload)
    model['buffers'][0]['byteLength'] = len(new_bin)
    new_bin.extend(b'\0' * (-len(new_bin) % 4))
    new_json = json.dumps(model, separators=(',', ':')).encode()
    new_json += b' ' * (-len(new_json) % 4)
    header = struct.pack('<4sIII4s', b'glTF', 2, 28 + len(new_json) + len(new_bin),
                         len(new_json), b'JSON')
    return header + new_json + struct.pack('<I4s', len(new_bin), b'BIN\0') + new_bin
