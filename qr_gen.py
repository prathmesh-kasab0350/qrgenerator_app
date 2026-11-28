"""Pure-Python ISO/IEC 18004 QR Code generator (Byte mode, ECC Level M).

Generates spec-compliant QR code matrices, SVG strings, and PNG images using
only the Python standard library (no Pillow or external packages required).
"""

import struct
import zlib
from typing import List, Tuple

# Galois Field GF(256) tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_val = 1
for _i in range(255):
    _GF_EXP[_i] = _val
    _GF_LOG[_val] = _i
    _val <<= 1
    if _val & 0x100:
        _val ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]

# Version specs for Error Correction Level M (Versions 1..10)
# Tuple: (total_data_codewords, ec_codewords_per_block, group1_blocks, group1_data, group2_blocks, group2_data)
_VERSION_SPEC_M = {
    1:  (16,  10, 1, 16, 0, 0),
    2:  (28,  16, 1, 28, 0, 0),
    3:  (44,  26, 1, 44, 0, 0),
    4:  (64,  18, 2, 32, 0, 0),
    5:  (86,  24, 2, 43, 0, 0),
    6:  (108, 16, 4, 27, 0, 0),
    7:  (124, 18, 4, 31, 0, 0),
    8:  (154, 22, 2, 38, 2, 39),
    9:  (182, 22, 3, 36, 2, 37),
    10: (216, 26, 4, 43, 1, 44),
}

# Alignment pattern center coordinates for Versions 1..10
_ALIGNMENT_COORDS = {
    1:  [],
    2:  [6, 18],
    3:  [6, 22],
    4:  [6, 26],
    5:  [6, 30],
    6:  [6, 34],
    7:  [6, 22, 38],
    8:  [6, 24, 42],
    9:  [6, 26, 46],
    10: [6, 28, 50],
}

# Remainder bits required after all data + ECC bits for Versions 1..10
_REMAINDER_BITS = {
    1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7, 7: 0, 8: 0, 9: 0, 10: 0
}

# Precomputed 15-bit format strings for ECC Level M (00) and masks 0..7
# Computed with BCH(15, 5) generator 0x537 and XOR mask 0x5412
_FORMAT_INFO_M = {
    0: 0b101010000010010,
    1: 0b101000100100101,
    2: 0b101111001111100,
    3: 0b101101101001011,
    4: 0b100010111111001,
    5: 0b100000011001110,
    6: 0b100111110010111,
    7: 0b100101010100000,
}

# Precomputed 18-bit version info strings for Versions 7..10 (Golay(18, 6))
_VERSION_INFO = {
    7:  0b000111110010010100,
    8:  0b001000010110111100,
    9:  0b001001101010011001,
    10: 0b001010010011010011,
}


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator_poly(degree: int) -> List[int]:
    poly = [1]
    for i in range(degree):
        next_poly = [0] * (len(poly) + 1)
        root = _GF_EXP[i]
        for j, coef in enumerate(poly):
            next_poly[j] ^= coef
            next_poly[j + 1] ^= _gf_mul(coef, root)
        poly = next_poly
    return poly


def _rs_encode(data: List[int], ec_count: int) -> List[int]:
    gen = _rs_generator_poly(ec_count)
    res = list(data) + [0] * ec_count
    for i in range(len(data)):
        coef = res[i]
        if coef != 0:
            for j in range(1, len(gen)):
                res[i + j] ^= _gf_mul(gen[j], coef)
    return res[len(data):]


def _choose_version(payload_len: int) -> int:
    for version in range(1, 11):
        total_data = _VERSION_SPEC_M[version][0]
        char_count_bits = 8 if version < 10 else 16
        # 4-bit mode indicator + char count + 8*payload_len + up to 4-bit terminator
        needed_bits = 4 + char_count_bits + payload_len * 8
        if needed_bits <= total_data * 8:
            return version
    raise ValueError("URL is too long for QR versions 1-10 (max ~213 bytes).")


def _encode_data_bits(payload: bytes, version: int) -> List[int]:
    total_data_cw = _VERSION_SPEC_M[version][0]
    total_data_bits = total_data_cw * 8
    char_count_bits = 8 if version < 10 else 16

    bits: List[int] = []

    def push_bits(val: int, count: int) -> None:
        for shift in range(count - 1, -1, -1):
            bits.append((val >> shift) & 1)

    # Byte mode indicator = 0100
    push_bits(0b0100, 4)
    push_bits(len(payload), char_count_bits)
    for byte in payload:
        push_bits(byte, 8)

    # Terminator (up to 4 zero bits)
    term_len = min(4, total_data_bits - len(bits))
    bits.extend([0] * term_len)

    # Pad to byte boundary
    while len(bits) % 8 != 0:
        bits.append(0)

    # Pad codewords 0xEC, 0x11 alternating
    pad_bytes = [0xEC, 0x11]
    idx = 0
    while len(bits) < total_data_bits:
        push_bits(pad_bytes[idx % 2], 8)
        idx += 1

    # Convert to codewords
    codewords = []
    for i in range(0, len(bits), 8):
        cw = 0
        for b in bits[i:i + 8]:
            cw = (cw << 1) | b
        codewords.append(cw)

    # Split into blocks and compute ECC
    _, ec_per_block, g1_blocks, g1_len, g2_blocks, g2_len = _VERSION_SPEC_M[version]
    data_blocks: List[List[int]] = []
    ec_blocks: List[List[int]] = []
    offset = 0

    for _ in range(g1_blocks):
        block = codewords[offset:offset + g1_len]
        offset += g1_len
        data_blocks.append(block)
        ec_blocks.append(_rs_encode(block, ec_per_block))

    for _ in range(g2_blocks):
        block = codewords[offset:offset + g2_len]
        offset += g2_len
        data_blocks.append(block)
        ec_blocks.append(_rs_encode(block, ec_per_block))

    # Interleave data codewords, then ECC codewords
    interleaved: List[int] = []
    max_data_len = max(len(b) for b in data_blocks)
    for col in range(max_data_len):
        for block in data_blocks:
            if col < len(block):
                interleaved.append(block[col])

    for col in range(ec_per_block):
        for ec in ec_blocks:
            interleaved.append(ec[col])

    out_bits: List[int] = []
    for cw in interleaved:
        for shift in range(7, -1, -1):
            out_bits.append((cw >> shift) & 1)
    out_bits.extend([0] * _REMAINDER_BITS[version])
    return out_bits


def _build_base_matrix(version: int) -> Tuple[List[List[int]], List[List[bool]]]:
    size = version * 4 + 17
    matrix = [[0] * size for _ in range(size)]
    reserved = [[False] * size for _ in range(size)]

    def set_module(r: int, c: int, val: int) -> None:
        matrix[r][c] = val
        reserved[r][c] = True

    def place_finder(top: int, left: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = top + dr, left + dc
                if 0 <= r < size and 0 <= c < size:
                    if 0 <= dr <= 6 and 0 <= dc <= 6:
                        on_outer = dr in (0, 6) or dc in (0, 6)
                        in_center = 2 <= dr <= 4 and 2 <= dc <= 4
                        set_module(r, c, 1 if (on_outer or in_center) else 0)
                    else:
                        set_module(r, c, 0)

    place_finder(0, 0)
    place_finder(0, size - 7)
    place_finder(size - 7, 0)

    # Alignment patterns
    coords = _ALIGNMENT_COORDS[version]
    for r_center in coords:
        for c_center in coords:
            # Skip corners overlapping finder patterns
            if (r_center == 6 and c_center == 6) or (
                r_center == 6 and c_center == size - 7
            ) or (r_center == size - 7 and c_center == 6):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    val = 1 if (abs(dr) == 2 or abs(dc) == 2 or (dr == 0 and dc == 0)) else 0
                    set_module(r_center + dr, c_center + dc, val)

    # Timing patterns
    for i in range(8, size - 8):
        bit = 1 if i % 2 == 0 else 0
        if not reserved[6][i]:
            set_module(6, i, bit)
        if not reserved[i][6]:
            set_module(i, 6, bit)

    # Dark module
    set_module(4 * version + 9, 8, 1)

    # Reserve format info areas
    for i in range(9):
        if i != 6:
            reserved[8][i] = True
            reserved[i][8] = True
    for i in range(8):
        reserved[8][size - 1 - i] = True
        reserved[size - 1 - i][8] = True

    # Version info for v >= 7
    if version >= 7:
        vinfo = _VERSION_INFO[version]
        for i in range(18):
            bit = (vinfo >> i) & 1
            r = i // 3
            c = size - 11 + (i % 3)
            set_module(r, c, bit)
            set_module(c, r, bit)

    return matrix, reserved


def _place_data_bits(matrix: List[List[int]], reserved: List[List[bool]], bits: List[int]) -> None:
    size = len(matrix)
    bit_idx = 0
    col = size - 1
    upward = True

    while col > 0:
        if col == 6:
            col -= 1
        row_range = range(size - 1, -1, -1) if upward else range(size)
        for row in row_range:
            for offset in (0, 1):
                c = col - offset
                if not reserved[row][c]:
                    matrix[row][c] = bits[bit_idx] if bit_idx < len(bits) else 0
                    bit_idx += 1
        col -= 2
        upward = not upward


def _mask_condition(mask_id: int, r: int, c: int) -> bool:
    if mask_id == 0:
        return (r + c) % 2 == 0
    if mask_id == 1:
        return r % 2 == 0
    if mask_id == 2:
        return c % 3 == 0
    if mask_id == 3:
        return (r + c) % 3 == 0
    if mask_id == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask_id == 5:
        return ((r * c) % 2) + ((r * c) % 3) == 0
    if mask_id == 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
    return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0


def _apply_format_info(matrix: List[List[int]], mask_id: int) -> None:
    size = len(matrix)
    fmt = _FORMAT_INFO_M[mask_id]

    # Horizontal & vertical around top-left finder
    for i in range(6):
        bit = (fmt >> i) & 1
        matrix[8][size - 1 - i] = bit
        matrix[i][8] = bit

    matrix[8][size - 7] = (fmt >> 6) & 1
    matrix[8][size - 8] = (fmt >> 7) & 1
    matrix[7][8] = (fmt >> 6) & 1
    matrix[8][8] = (fmt >> 7) & 1
    matrix[8][7] = (fmt >> 8) & 1
    matrix[size - 7][8] = (fmt >> 8) & 1

    # Remaining bits (9..14)
    for i in range(9, 15):
        bit = (fmt >> i) & 1
        matrix[8][14 - i] = bit
        matrix[size - 15 + i][8] = bit


def _penalty_score(matrix: List[List[int]]) -> int:
    size = len(matrix)
    score = 0

    # Rule 1: 5+ consecutive modules of same color in row or col
    for line_is_row in (True, False):
        for i in range(size):
            run_val = -1
            run_len = 0
            for j in range(size):
                val = matrix[i][j] if line_is_row else matrix[j][i]
                if val == run_val:
                    run_len += 1
                else:
                    if run_len >= 5:
                        score += 3 + (run_len - 5)
                    run_val = val
                    run_len = 1
            if run_len >= 5:
                score += 3 + (run_len - 5)

    # Rule 2: 2x2 blocks of same color
    for r in range(size - 1):
        for c in range(size - 1):
            v = matrix[r][c]
            if v == matrix[r][c + 1] == matrix[r + 1][c] == matrix[r + 1][c + 1]:
                score += 3

    # Rule 3: 1011101 with 4 light modules on either side
    p1 = (1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0)
    p2 = (0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1)
    for i in range(size):
        row = matrix[i]
        col = [matrix[r][i] for r in range(size)]
        for k in range(size - 10):
            if tuple(row[k:k + 11]) in (p1, p2):
                score += 40
            if tuple(col[k:k + 11]) in (p1, p2):
                score += 40

    # Rule 4: dark module ratio deviation from 50%
    dark = sum(sum(r) for r in matrix)
    total = size * size
    pct = (dark * 100) // total
    prev_mult = (pct // 5) * 5
    next_mult = prev_mult + 5
    score += min(abs(prev_mult - 50) // 5, abs(next_mult - 50) // 5) * 10

    return score


def generate_qr_matrix(text: str) -> List[List[int]]:
    """Return a 2D list (0=light, 1=dark) representing the QR code for text."""
    payload = text.encode("utf-8")
    version = _choose_version(len(payload))
    bits = _encode_data_bits(payload, version)
    base_matrix, reserved = _build_base_matrix(version)
    _place_data_bits(base_matrix, reserved, bits)

    size = len(base_matrix)
    best_matrix = None
    best_score = None

    for mask_id in range(8):
        candidate = [row[:] for row in base_matrix]
        for r in range(size):
            for c in range(size):
                if not reserved[r][c] and _mask_condition(mask_id, r, c):
                    candidate[r][c] ^= 1
        _apply_format_info(candidate, mask_id)
        score = _penalty_score(candidate)
        if best_score is None or score < best_score:
            best_score = score
            best_matrix = candidate

    return best_matrix


def render_qr_svg(text: str, module_px: int = 8, quiet: int = 4, dark_hex: str = "#321b24") -> str:
    """Render QR code as a crisp standalone SVG string."""
    matrix = generate_qr_matrix(text)
    size = len(matrix)
    total_modules = size + quiet * 2
    px_size = total_modules * module_px

    rects = []
    for r, row in enumerate(matrix):
        for c, val in enumerate(row):
            if val:
                x = (c + quiet) * module_px
                y = (r + quiet) * module_px
                rects.append(f'<rect x="{x}" y="{y}" width="{module_px}" height="{module_px}"/>')

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {px_size} {px_size}" '
        f'width="{px_size}" height="{px_size}" shape-rendering="crispEdges">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>'
        f'<g fill="{dark_hex}">{"".join(rects)}</g>'
        f"</svg>"
    )


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def render_qr_png(
    text: str,
    module_px: int = 10,
    quiet: int = 4,
    dark_rgb: Tuple[int, int, int] = (50, 27, 36),
) -> bytes:
    """Render QR code as RGB PNG bytes using zlib + struct."""
    matrix = generate_qr_matrix(text)
    size = len(matrix)
    total_modules = size + quiet * 2
    img_size = total_modules * module_px

    dark_pixel = bytes(dark_rgb)
    light_pixel = b"\xff\xff\xff"

    raw_rows = bytearray()
    light_scanline = b"\x00" + (light_pixel * img_size)

    for _ in range(quiet * module_px):
        raw_rows.extend(light_scanline)

    for row in matrix:
        row_bytes = bytearray(b"\x00")
        row_bytes.extend(light_pixel * (quiet * module_px))
        for val in row:
            row_bytes.extend((dark_pixel if val else light_pixel) * module_px)
        row_bytes.extend(light_pixel * (quiet * module_px))
        for _ in range(module_px):
            raw_rows.extend(row_bytes)

    for _ in range(quiet * module_px):
        raw_rows.extend(light_scanline)

    ihdr = struct.pack("!IIBBBBB", img_size, img_size, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=6)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )
