# LEGO Star Wars: The Skywalker Saga animation importer for Blender.
#
# Reads a character skeleton from a .ghg model and a .an4 animation (unpacked game files, e.g. from
# tools/anim-research/extract-game-files.bat) and builds an armature with the animation as an action.
#
# The ANI-E decoding builds on the ANI-D layout and sampler documented by TTGames-Workshop
# (Loomirr and contributors): https://github.com/Loomirr/TTGames-Workshop
# Format notes: notes/omp/an4-format.md in the ReOMP repository.

bl_info = {
    "name": "LEGO Skywalker Saga animations (.an4)",
    "author": "ReOMP (decoder based on TTGames-Workshop research)",
    "version": (0, 5, 0),
    "blender": (3, 6, 0),
    "location": "File > Import / Export",
    "description": "Import game characters (.ghg) and animations (.an4); export animations as a mod",
    "category": "Import-Export",
}

import math
import os
import struct

# ----------------------------------------------------------------------------------------------
# Pure Python part (no Blender): skeleton and animation readers
# ----------------------------------------------------------------------------------------------


class FormatError(ValueError):
    pass


def _mul4(a, b):
    """4x4 row-major product a*b (row-vector convention: v' = v * M)."""
    return [sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4)) for r in range(4) for c in range(4)]


def read_skeleton(data):
    """Bones of a GHG model: list of dicts name, parent, local (row-major 4x4, row vectors), world."""
    o = data.find(b"LOGH")
    if o < 0:
        raise FormatError("This model has no skeleton (no LOGH block)")
    n = struct.unpack_from(">I", data, o + 12)[0]
    if not 0 < n <= 512:
        raise FormatError("Unexpected bone count %d" % n)
    p = o + 16
    bones = []
    for _ in range(n):
        ln = struct.unpack_from(">H", data, p)[0]
        name = data[p + 2:p + 1 + ln].decode("latin1")
        p += 2 + ln + 64 + 12
        par = data[p]
        p += 2
        bones.append(dict(name=name, parent=-1 if par == 0xFF else par))
    if struct.unpack_from(">I", data, p + 4)[0] != n:
        raise FormatError("Skeleton layout not recognised")
    p += 8
    for i, b in enumerate(bones):
        local = list(struct.unpack_from(">16f", data, p + 64 * i))
        b["local"] = local
        b["world"] = _mul4(local, bones[b["parent"]]["world"]) if 0 <= b["parent"] < i else local
    return bones


def _half(h):
    s, e, f = (h >> 15) & 1, (h >> 10) & 31, h & 1023
    if e == 0:
        v = (f / 1024) * 2 ** -14
    elif e == 31:
        v = float("inf") if not f else float("nan")
    else:
        v = (1 + f / 1024) * 2 ** (e - 15)
    return -v if s else v


# vertex field usages and value types in GHG/GSC vertex streams
USE_POS, USE_NORMAL, USE_UV, USE_BONES, USE_WEIGHTS = 0, 1, 5, 9, 10
_TYPE_SIZE = [0, 0, 8, 12, 16, 4, 8, 4, 4, 4]


def read_meshes(data, include_rigid=False):
    """Mesh parts of a GHG/GSC model (HSEM 0xC9 block). Each part: dict pos, uv0, uv1, tris, bones, weights.

    Detail levels repeat a piece with the same bounds; only the most detailed copy of each is kept
    (same rule as tools/minifig-viewer/model.js)."""
    be = lambda p: struct.unpack_from(">I", data, p)[0]
    h = data.find(b"HSEM")
    if h < 0 or be(h + 4) != 0xC9:
        raise FormatError("No mesh data (HSEM) in this model")
    q = h + 8
    n = be(q)
    q += 4
    ref = 4
    lists, idxs, parts = {}, {}, []
    for _ in range(n):
        q += 4
        if data[q:q + 4] != b"SMNR":
            raise FormatError("Unexpected mesh layout")
        q += 8
        lc = be(q)
        q += 4
        pl = []
        for _ in range(lc):
            m = be(q)
            q += 4
            if m & 0xC0000000:
                pl.append(m & 0xFFFF)
                q += 8
                continue
            cnt = be(q + 4)
            q += 16
            dc = be(q)
            q += 4
            defs = [tuple(data[q + 3 * k:q + 3 * k + 3]) for k in range(dc)]
            q += 3 * dc + 6
            stride = defs[-1][2] + _TYPE_SIZE[defs[-1][1]]
            lists[ref] = dict(defs=defs, stride=stride, count=cnt, data=q)
            pl.append(ref)
            ref += 1
            q += stride * cnt + 4
        q += 4
        m = be(q)
        q += 4
        if m & 0xC0000000:
            ix = m & 0xFFFF
            q += 4
        else:
            ic = be(q + 4)
            q += 12
            idxs[ref] = dict(count=ic, data=q)
            ix = ref
            ref += 1
            q += 2 * ic
        info = q
        ioff, icnt, voff = be(q), be(q + 4), be(q + 8)
        vcnt = be(q + 14)
        q = info + 22
        num = struct.unpack_from(">i", data, q)[0]
        q += 4
        if num > 0:
            q += num
        num2 = struct.unpack_from(">i", data, q)[0]
        q += 4
        if num2 > 0:
            raise FormatError("Unsupported mesh (relative positions)")
        q += 44
        ref += 2
        parts.append(dict(lists=pl, idx=ix, ioff=ioff, icnt=icnt, voff=voff, vcnt=vcnt))

    def field(P, use):
        for k in P["lists"]:
            L = lists.get(k)
            if L:
                for d in L["defs"]:
                    if d[0] == use:
                        return L, d
        return None, None

    def read_part(P):
        Lp, dp = field(P, USE_POS)
        Lu, du = field(P, USE_UV)
        Lb, db = field(P, USE_BONES)
        Lw, dw = field(P, USE_WEIGHTS)
        pos, uv0, uv1, bones, weights = [], [], [], [], []
        for j in range(P["voff"], P["voff"] + P["vcnt"]):
            o = Lp["data"] + j * Lp["stride"] + dp[2]
            if dp[1] in (5, 6):
                hs = struct.unpack_from("<3H", data, o)
                pos.append((_half(hs[0]), _half(hs[1]), _half(hs[2]) if dp[1] == 6 else 0.0))
            else:
                pos.append(struct.unpack_from("<3f", data, o))
            if Lu:
                o = Lu["data"] + j * Lu["stride"] + du[2]
                hs = struct.unpack_from("<4H" if du[1] == 6 else "<2H", data, o)
                uv0.append((_half(hs[0]), _half(hs[1])))
                uv1.append((_half(hs[2]), _half(hs[3])) if du[1] == 6 else uv0[-1])
            if Lb and Lw:
                ob = Lb["data"] + j * Lb["stride"] + db[2]
                ow = Lw["data"] + j * Lw["stride"] + dw[2]
                bones.append(tuple(data[ob:ob + 4]))
                weights.append(tuple(x / 255 for x in data[ow:ow + 4]))
        I = idxs[P["idx"]]
        ids = struct.unpack_from("<%dH" % P["icnt"], data, I["data"] + 2 * P["ioff"])
        tris = [ids[k:k + 3] for k in range(0, len(ids) - 2, 3)]
        return dict(pos=pos, uv0=uv0, uv1=uv1, bones=bones, weights=weights, tris=tris)

    use = [P for P in parts if field(P, USE_POS)[0] and P["idx"] in idxs and P["icnt"] >= 3]
    textured = [P for P in use if field(P, USE_UV)[0]]
    use = textured or use
    skinned = [P for P in use if field(P, USE_BONES)[0]]
    if skinned and not include_rigid:
        use = skinned      # skinned model: the unskinned parts are posed copies and break-up pieces
    groups = []
    for i, P in enumerate(use):
        part = read_part(P)
        xs = list(zip(*part["pos"]))
        mn, mx = [min(c) for c in xs], [max(c) for c in xs]
        key = tuple(P["lists"])

        def same(g):
            for c in range(3):
                ca, cb = (g["mn"][c] + g["mx"][c]) / 2, (mn[c] + mx[c]) / 2
                ea, eb = g["mx"][c] - g["mn"][c], mx[c] - mn[c]
                if abs(ca - cb) >= 0.012 or abs(ea - eb) > 0.2 * max(ea, eb) + 0.004:
                    return False
            return True
        part["rigid"] = not part["weights"]
        g = next((g for g in groups if same(g) and g["part"]["rigid"] == part["rigid"]), None)
        if not g:
            groups.append(dict(mn=mn, mx=mx, part=part, icnt=P["icnt"], index=parts.index(P)))
        elif P["icnt"] > g["icnt"]:
            g.update(part=part, icnt=P["icnt"], index=parts.index(P))
    out = []
    for g in groups:
        g["part"]["index"] = g["index"]
        out.append(g["part"])
    return out


def _resource_body(data):
    """Skip the .CC4HSERHSER resource header (big-endian length at 0)."""
    if data[4:8] != b".CC4":
        raise FormatError("Not an unpacked game resource (expected the .CC4 header)")
    return data[struct.unpack_from(">I", data, 0)[0] + 4:]


def block_refs(body, e):
    """Animation blocks in an .an4 body that a record points to, in record order: [(record offset, block offset)]."""
    tag = b"ANIE" if e == ">" else b"EINA"
    blocks = set()
    i = body.find(tag)
    while i >= 0:
        blocks.add(i)
        i = body.find(tag, i + 1)
    refs = []
    for o in range(0, len(body) - 3, 4):
        v = struct.unpack_from(e + "I", body, o)[0]
        if v in blocks and v != o:
            refs.append((o, v))
    return refs


def find_block(body, e, clip=0):
    """The block the game plays: the clip-th one pointed to by a record (the first is the body animation)."""
    refs = block_refs(body, e)
    if not refs:
        raise FormatError("No ANI-E animation block in this file")
    # the first referenced blocks drive the full skeleton; later ones are face/cape actors with fewer bones
    most = max(struct.unpack_from(e + "H", body, b + 4)[0] for _, b in refs)
    main = [b for _, b in refs if struct.unpack_from(e + "H", body, b + 4)[0] == most]
    return main[min(clip, len(main) - 1)]


class Animation:
    """ANI-E block of an .an4 file. Sample with values(key) -> per node [tx, ty, tz, rx, ry, rz]."""

    def __init__(self, data, clip=0):
        body = _resource_body(data)
        e = "<" if body[0] in (0x14, 0x15, 0x16) and body[1] == 0 else ">"
        at = find_block(body, e, clip)
        a = body[at:]
        self.e, self.a = e, a
        g = lambda f, o: struct.unpack_from(e + f, a, o)
        self.nodes, self.keys, self.stride, _, self.curves, _ = g("6H", 4)
        self.int_constants = a[17]
        self.flags = a[19]
        self.frames = g("H", 22)[0]
        self.minimum, self.scale = g("2f", 28)
        self.offs = g("9I", 36)
        self.ratio, self.first = g("2f", 72)
        if self.curves not in (6, 9):
            raise FormatError("Only skeletal animations with 6 or 9 curves per bone are supported (this one has %d)" % self.curves)
        types = g("%dH" % (self.nodes * self.curves), self.offs[2])
        self.node_flags = a[self.offs[4]:self.offs[4] + self.nodes]
        embedded = bool(self.flags & 0x20)
        if not embedded:
            raise FormatError("Animation layout without embedded types is not supported yet (flags 0x%02x)" % self.flags)
        # names at the end of the body: "<animation>\0<rig>\0"
        tail = body.rstrip(b"\0").split(b"\0")
        self.name = tail[-2].decode("latin1", "replace") if len(tail) >= 2 else ""
        self.rig = tail[-1].decode("latin1", "replace") if tail else ""
        self.desc = []
        kc, sc = 0, self.offs[0]
        for n in range(self.nodes):
            for c in range(self.curves):
                t = types[n * self.curves + c]
                kind = t & 0x7FFF
                active = bool(self.node_flags[n] & (2 if c < 3 else 1 if c < 6 else 8))
                d = dict(kind=kind, step=bool(t & 0x8000), active=active)
                if active and kind in (6, 7):
                    d["ko"] = kc
                    d["scale"], d["min"] = g("2f", sc)
                    kc += 4 if kind == 6 else 8
                    sc += 8
                elif active and kind < 16 and kind not in (14, 15):
                    raise FormatError("Curve type %d is not supported yet" % kind)
                self.desc.append(d)
        if kc != self.stride:
            raise FormatError("Key layout mismatch (%d bytes, header says %d)" % (kc, self.stride))

    def _w(self, at):
        return struct.unpack_from(self.e + "I", self.a, at)[0]

    def _h4(self, at):
        return struct.unpack_from(self.e + "4H", self.a, at)

    def values(self, key):
        """Per node [tx, ty, tz, rx, ry, rz, sx, sy, sz] at a key index (float allowed).
        Inactive channels are None (keep the rest pose)."""
        key = max(0.0, min(self.keys - 1.0, key))
        whole = int(key)
        q, grp, frac = whole % 4, whole // 4, key - whole
        out = []
        base = self.offs[3]
        for d in self.desc:
            k = d["kind"]
            if not d["active"]:
                v = None
            elif k == 14:
                v = 0.0
            elif k == 15:
                v = 1.0
            elif k >= 16:
                v = k * self.scale + self.minimum
            else:
                cur = base + grp * self.stride + d["ko"]
                ngroups = (self.keys + 7) // 4

                def at_group(n):  # same curve, n groups further on (clamped to the stored groups)
                    return base + min(grp + n, ngroups - 1) * self.stride + d["ko"]
                if k == 6:
                    w0, w1 = self._w(cur), self._w(at_group(1))
                    v0, v1 = w0 & 255, w1 & 255
                    t = [((w0 >> (8 + i * 6)) & 63) / 63 for i in range(4)]
                    tn = ((w1 >> 8) & 63) / 63
                    v2 = self._w(at_group(2)) & 255
                else:
                    h0, h1 = self._h4(cur), self._h4(at_group(1))
                    v0, v1 = h0[0], h1[0]
                    t = [(h0[i] & 0xFFF) / 4095 for i in (1, 2, 3)]
                    t.append(((h0[1] >> 12) | ((h0[2] & 0xF000) >> 8) | ((h0[3] & 0xF000) >> 4)) / 4095)
                    tn = (h1[1] & 0xFFF) / 4095
                    v2 = self._h4(at_group(2))[0]
                f = 0.0 if d["step"] else frac
                if q < 3:
                    packed = v0 + (v1 - v0) * (t[q] + (t[q + 1] - t[q]) * f)
                else:
                    va = v0 + (v1 - v0) * t[3]
                    vb = v1 + (v2 - v1) * tn
                    packed = va + (vb - va) * f
                v = packed * d["scale"] + d["min"]
            out.append(v)
        n = self.curves
        return [out[i:i + n] + [None] * (9 - n) for i in range(0, len(out), n)]


def euler_xyz_matrix(rx, ry, rz):
    """Engine rotation as a column-vector 3x3 matrix: Rz * Ry * Rx (X applied first)."""
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    return [
        [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
        [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
        [-sy, cy * sx, cy * cx],
    ]


def game_to_blender(m4_col):
    """Game space (y up, left-handed) to Blender (z up): swap y and z on both sides."""
    P = [0, 2, 1, 3]
    return [[m4_col[P[r]][P[c]] for c in range(4)] for r in range(4)]


def row_to_col(m16):
    """Row-major row-vector 4x4 (game) to a column-vector 4x4 matrix."""
    return [[m16[c * 4 + r] for c in range(4)] for r in range(4)]


def flip_z(m4_col):
    """F*M*F with F = diag(1, 1, -1): between the skeleton's space and the animation curves' space.

    The curves are stored with z mirrored relative to the model and its bind pose (the same z reflection
    TTGames-Workshop applies to ANI-D curves): a finger whose bind offset is +0.021 on z is keyed at -0.021,
    and rotations about x and y change sign while those about z don't."""
    return [[-v if (r == 2) != (c == 2) and r < 3 and c < 4 else v for c, v in enumerate(row)]
            for r, row in enumerate(m4_col)]


def local_matrix(values, rest_local_col):
    """Column-vector local matrix (model space) from sampled [tx,ty,tz,rx,ry,rz,sx,sy,sz]; None keeps rest."""
    tx, ty, tz, rx, ry, rz = values[:6]
    sx, sy, sz = (list(values[6:9]) + [None] * 3)[:3]
    m = flip_z(rest_local_col)                                  # work in the curves' space
    if rx is not None and ry is not None and rz is not None:
        R = euler_xyz_matrix(rx, ry, rz)
        scl = [1.0 if v is None else v for v in (sx, sy, sz)]
        for r in range(3):
            for c in range(3):
                m[r][c] = R[r][c] * scl[c]
    for r, v in enumerate((tx, ty, tz)):
        if v is not None:
            m[r][3] = v
    return flip_z(m)


# ----------------------------------------------------------------------------------------------
# Writing: encode sampled curves into an ANI-E block and put it into a copy of an original .an4
# ----------------------------------------------------------------------------------------------

def euler_xyz_from_matrix(R, prev=None):
    """Inverse of euler_xyz_matrix. With prev, picks the equivalent angles closest to it (no 2*pi jumps)."""
    sy = max(-1.0, min(1.0, -R[2][0]))
    ry = math.asin(sy)
    if abs(sy) < 0.999999:
        rx = math.atan2(R[2][1], R[2][2])
        rz = math.atan2(R[1][0], R[0][0])
    else:  # gimbal lock: put everything on x
        rz = 0.0
        rx = math.atan2(-R[1][2], R[1][1]) if sy > 0 else math.atan2(-R[1][2], R[1][1])
    sols = [(rx, ry, rz), (rx + math.pi, math.pi - ry, rz + math.pi)]
    if prev is None:
        return sols[0]
    best, bd = None, None
    for sol in sols:
        sol = tuple(a + 2 * math.pi * round((p - a) / (2 * math.pi)) for a, p in zip(sol, prev))
        d = sum((a - p) ** 2 for a, p in zip(sol, prev))
        if bd is None or d < bd:
            best, bd = sol, d
    return best


def _encode_type6(values):
    """Values of one curve at every key -> (scale, minimum, [u32 per group]). Each group of 4 keys stores an 8-bit
    anchor and four 6-bit blends towards the next group's anchor, so the anchors are chosen to bracket each group."""
    K = len(values)
    G = (K + 7) // 4
    vmin, vmax = min(values), max(values)
    scale = (vmax - vmin) / 255 or 1e-9
    p = [(v - vmin) / scale for v in values]
    groups = [p[4 * g:4 * g + 4] for g in range(G)]      # groups past the last key are empty (padding)

    def cands(g):
        c = {0, 255}
        for gg in (g - 1, g):
            if 0 <= gg < G and groups[gg]:
                c.update(int(round(x)) for x in groups[gg])
                c.add(int(math.floor(min(groups[gg]))))
                c.add(int(math.ceil(max(groups[gg]))))
        return sorted(max(0, min(255, x)) for x in c)

    def fit(a, b, grp):
        err, ts = 0.0, []
        for x in grp:
            if a == b:
                t = 0
            else:
                t = max(0, min(63, int(round((x - a) / (b - a) * 63))))
            err += (a + (b - a) * t / 63 - x) ** 2
            ts.append(t)
        return err, ts
    C = [cands(g) for g in range(G)]
    # dynamic programming over the anchor of each group (anchor g and g+1 bound group g)
    cost = {a: 0.0 for a in C[0]}
    back = []
    for g in range(G - 1):
        nc, nb = {}, {}
        for b in C[g + 1]:
            best = None
            for a, ca in cost.items():
                e = ca + fit(a, b, groups[g])[0]
                if best is None or e < best[0]:
                    best = (e, a)
            nc[b], nb[b] = best
        cost, back = nc, back + [nb]
    # last group: blends towards itself (its keys are padding past the end)
    last = min(cost, key=lambda a: cost[a] + fit(a, a, groups[G - 1])[0])
    anchors = [last]
    for nb in reversed(back):
        anchors.append(nb[anchors[-1]])
    anchors.reverse()
    words = []
    for g in range(G):
        a = anchors[g]
        b = anchors[g + 1] if g + 1 < G else a
        _, ts = fit(a, b, groups[g])
        ts += [ts[-1] if ts else 0] * (4 - len(ts))
        w = a
        for q, t in enumerate(ts):
            w |= t << (8 + 6 * q)
        words.append(w)
    return scale, vmin, words


def encode_block(samples, template, node_flags=None, timing=None):
    """samples[key][node] = [tx, ty, tz, rx, ry, rz] (curve space, absolute local values; None = rest pose).
    template: Animation of the original block (byte order, flags). timing: (frames, ratio, first) to write;
    default one key per frame. Returns the new block bytes."""
    e = template.e
    K = len(samples)
    nodes = len(samples[0])
    curves = 6
    flags = (template.flags | 0x20 | 0x80) & ~0x10
    nflags = list(node_flags if node_flags is not None else template.node_flags)
    chans = []
    for n in range(nodes):
        for c in range(curves):
            vals = [samples[k][n][c] for k in range(K)]
            chans.append(None if any(v is None for v in vals) else vals)
    # constants share one scale: keep the small ones as constants, larger ones become flat keyed curves
    consts = [v[0] for v in chans if v and max(v) - min(v) < 1e-6 and abs(v[0]) > 1e-7]
    cmin, cmax = (min(consts), max(consts)) if consts else (0.0, 0.0)
    if cmax - cmin > 0.6:   # precision guard, like the game's own files (range of a few tenths)
        mid = sorted(consts)[len(consts) // 2]
        cmin, cmax = mid - 0.3, mid + 0.3
    cscale = max((cmax - cmin) / 32000, 1e-7)
    cbase = cmin - 16 * cscale
    types, scalemin, keyed, constlist = [], [], [], []
    for i, vals in enumerate(chans):
        n, c = divmod(i, curves)
        group_bit = 2 if c < 3 else 1
        if vals is None or not (nflags[n] & group_bit):
            types.append(14)
            continue
        flat = max(vals) - min(vals) < 1e-6
        if flat and abs(vals[0]) < 1e-7:
            types.append(14)
            continue
        if flat:
            kind = int(round((vals[0] - cbase) / cscale))
            if 16 <= kind <= 0x7FFF and abs(kind * cscale + cbase - vals[0]) < 2e-5:
                types.append(kind)
                if kind - 16 not in constlist:
                    constlist.append(kind - 16)
                continue
        types.append(6)
        sc, mn, words = _encode_type6(vals)
        scalemin.append((sc, mn))
        keyed.append(words)
    G = (K + 7) // 4
    stride = 4 * len(keyed)
    # sections, in the game's order: constants, types, (scale, min), key groups, node flags
    def al(x):
        return (x + 3) & ~3
    o_const = 0x50
    o_types = al(o_const + 2 * len(constlist))
    o_scale = al(o_types + 2 * len(types))
    o_keys = al(o_scale + 8 * len(scalemin))
    o_flags = o_keys + G * stride
    end = al(o_flags + nodes)
    b = bytearray(end)
    b[0:0x50] = template.a[0:0x50]
    # +14 keeps the original's value: the game's minifig animations have 0 there, and a block written with
    # 0xFFFF (copied from an R2 walk) stayed frozen on its first key in the game
    struct.pack_into(e + "6H", b, 4, nodes, K, stride, 0, curves, struct.unpack_from(e + "H", template.a, 14)[0])
    b[16], b[17], b[18], b[19] = 0, 0, 0, flags
    frames, ratio, first = timing if timing else (K, 1.0, 0.0)
    struct.pack_into(e + "H", b, 22, frames)
    struct.pack_into(e + "2f", b, 28, cbase, cscale)
    struct.pack_into(e + "9I", b, 36, o_scale, o_const, o_types, o_keys, o_flags, 0, 0, 0, 0)
    struct.pack_into(e + "2f", b, 72, ratio, first)
    struct.pack_into(e + "%dH" % len(constlist), b, o_const, *constlist)
    struct.pack_into(e + "%dH" % len(types), b, o_types, *types)
    for i, (sc, mn) in enumerate(scalemin):
        struct.pack_into(e + "2f", b, o_scale + 8 * i, sc, mn)
    for g in range(G):
        for j, words in enumerate(keyed):
            struct.pack_into(e + "I", b, o_keys + g * stride + 4 * j, words[g])
    b[o_flags:o_flags + nodes] = bytes(nflags)
    return bytes(b)


def patch_curves(data, new_values, clip=0):
    """Copy of an original .an4 with only the data of curves that are already keyed (type 6) re-encoded.

    new_values: {(node, curve): [value at every key]} in curve space. Nothing else changes, not even the size,
    so this is the safest edit the game can get. Raises FormatError for a curve the original doesn't key."""
    hl = struct.unpack_from(">I", data, 0)[0] + 4
    body = bytearray(data[hl:])
    A = Animation(data, clip)
    e = A.e
    at = find_block(bytes(body), e, clip)
    sc_at = {}
    o = A.offs[0]
    for i, d in enumerate(A.desc):
        if d["active"] and d["kind"] in (6, 7):
            sc_at[i] = o
            o += 8
    for (n, c), vals in new_values.items():
        i = n * A.curves + c
        d = A.desc[i]
        if not (d["active"] and d["kind"] == 6):
            raise FormatError("Curve %d of bone %d isn't keyed in the original" % (c, n))
        if len(vals) != A.keys:
            raise FormatError("Curve needs %d values" % A.keys)
        sc, mn, words = _encode_type6(vals)
        struct.pack_into(e + "2f", body, at + sc_at[i], sc, mn)
        for g, w in enumerate(words):
            struct.pack_into(e + "I", body, at + A.offs[3] + g * A.stride + d["ko"], w)
    return bytes(data[:hl]) + bytes(body)


CHANNELS = ("move X", "move Y", "move Z", "rotate X", "rotate Y", "rotate Z")


def plan_patch(template, samples, rest, names):
    """Which curves an edit touches. samples[key][node] = 6 curve-space values; rest[node] = the rest pose in curve
    space. Returns ({(node, curve): values} for curves the original keys, [warnings for the others]).

    Only curves the original already keys can be changed without changing the file's size, and only same-size
    changes reach the game (as patches; a replaced .an4 file doesn't play)."""
    orig = [template.values(k) for k in range(template.keys)]
    edits, skipped = {}, []
    for n in range(template.nodes):
        for c in range(6):
            tol = 2e-4 if c < 3 else 0.0035
            ov = [orig[k][n][c] if orig[k][n][c] is not None else rest[n][c] for k in range(template.keys)]
            nv = [samples[k][n][c] for k in range(template.keys)]
            diff = max(abs(a - b) if c < 3 else abs(math.remainder(a - b, 2 * math.pi)) for a, b in zip(ov, nv))
            if diff <= tol:
                continue
            d = template.desc[n * template.curves + c]
            if d["active"] and d["kind"] == 6:
                edits[(n, c)] = nv
            else:
                skipped.append("%s %s (%s)" % (names[n], CHANNELS[c], "%.1f deg" % math.degrees(diff) if c >= 3 else "%.3f" % diff))
    return edits, skipped


def patch_actions(orig, new, game_path):
    """asset-replacement/patch actions that turn the original file's bytes into `new` (same length) as the game
    unpacks it. Changed bytes close together share one patch; each `find` is at least 32 bytes and unique in the
    file, so it can't hit other files by chance."""
    if len(orig) != len(new):
        raise FormatError("A patch can't change the file's size")
    runs = []
    for i in range(len(orig)):
        if orig[i] != new[i]:
            if runs and i - runs[-1][1] <= 48:
                runs[-1][1] = i
            else:
                runs.append([i, i])
    acts = []
    for s0, e0 in runs:
        pad = 0
        while True:
            a, b = max(0, s0 - 12 - pad), min(len(orig), e0 + 13 + pad)
            if b - a >= 32 and orig.count(orig[a:b]) == 1:
                break
            if a == 0 and b == len(orig):
                break
            pad += 4
        acts.append({"typeId": "asset-replacement/patch",
                     "payload": {"path": game_path, "find": orig[a:b].hex(), "replace": new[a:b].hex()}})
    return acts


ASSET_REPLACEMENT_MIN_VERSION = "1.0.0"


def write_patch_mod(mod_dir, mod_name, game_path, actions):
    """Writes (or updates) a patch mod: mod.json only. This animation's earlier patches are replaced, other
    animations' patches are kept. Also writes <mod>-<version>.zip next to the folder for the Mod Manager."""
    import json
    import zipfile
    os.makedirs(mod_dir, exist_ok=True)
    mpath = os.path.join(mod_dir, "mod.json")
    man = {}
    if os.path.exists(mpath):
        with open(mpath, encoding="utf-8-sig") as f:
            man = json.load(f)
    old = str(man.get("version", ""))
    ver = [1, 0, 0]
    if old:
        ver = ([int(x) if x.isdigit() else 0 for x in old.split(".")] + [0, 0, 0])[:3]
        ver[2] += 1
    version = "%d.%d.%d" % tuple(ver)
    key = game_path.replace("\\", "/").lower()
    kept = [a for a in man.get("actions", [])
            if str(a.get("payload", {}).get("path", "")).replace("\\", "/").lower() != key]
    deps = [d for d in man.get("dependencies", []) if d.get("id") != "asset-replacement"]
    deps.append({"id": "asset-replacement", "minVersion": ASSET_REPLACEMENT_MIN_VERSION})
    man = {"name": man.get("name", mod_name),
           "description": man.get("description", "Animations made in Blender."),
           "version": version, "dependencies": deps, "actions": kept + actions}
    with open(mpath, "w", encoding="utf-8") as f:
        json.dump(man, f, indent=1)
    mod_id = os.path.basename(os.path.normpath(mod_dir))
    zpath = os.path.join(os.path.dirname(os.path.normpath(mod_dir)), "%s-%s.zip" % (mod_id, version))
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for root, _, files in os.walk(mod_dir):
            for fn in files:
                full = os.path.join(root, fn)
                z.write(full, os.path.join(mod_id, os.path.relpath(full, mod_dir)).replace(os.sep, "/"))
    return mpath, zpath


def replace_block(data, new_block, nodes, clip=0):
    """Copy of an original .an4 whose main animation block (the one driving `nodes` bones) is replaced in place.

    The new block takes the old one's place and everything after it (face actor, its blocks, the names) moves
    along, so the file keeps the game's own layout. Offsets in the part before the block that point past the old
    block are moved by the same amount; the data after it only uses offsets relative to itself."""
    hl = struct.unpack_from(">I", data, 0)[0] + 4
    head, body = data[:hl], bytes(data[hl:])
    e = "<" if body[0] in (0x14, 0x15, 0x16) and body[1] == 0 else ">"
    refs = [(r, b) for r, b in block_refs(body, e) if struct.unpack_from(e + "H", body, b + 4)[0] == nodes]
    if not refs:
        raise FormatError("The original file has no animation block for %d bones" % nodes)
    blocks = sorted(set(b for _, b in refs))
    start = blocks[min(clip, len(blocks) - 1)]
    a = body[start:]
    flags_at = struct.unpack_from(e + "I", a, 36 + 16)[0]          # section [4], node flags, ends the block
    n = struct.unpack_from(e + "H", a, 4)[0]
    end = start + ((flags_at + n + 3) & ~3)
    while end % 4:
        end += 1
    nb = bytearray(new_block)
    while len(nb) % 4:
        nb.append(0)
    # keep the old block's alignment relation for what follows (offsets after it are 4- or 16-aligned)
    while (start + len(nb)) % 16 != end % 16:
        nb += b"\0\0\0\0"
    delta = start + len(nb) - end
    pre = bytearray(body[:start])
    for o in range(0, start - 3, 4):
        v = struct.unpack_from(e + "I", pre, o)[0]
        if end <= v <= len(body) and o != 4:
            struct.pack_into(e + "I", pre, o, v + delta)
    out = pre + nb + body[end:]
    struct.pack_into(e + "I", out, 4, len(out))
    return bytes(head) + bytes(out)


def game_path_of(path):
    """Game resource path of an extracted file: the part after .../files/ (as written by extract-game-files)."""
    p = path.replace("\\", "/")
    k = p.lower().rfind("/files/")
    return p[k + 7:].lower() if k >= 0 else None


V1_MIN_VERSION = "0.3.0"


def write_mod(mod_dir, mod_name, game_path, data):
    """Write the file into an OMP mod folder and register it as a replacement for the game's file."""
    import json
    os.makedirs(mod_dir, exist_ok=True)
    dest = os.path.join(mod_dir, *game_path.split("/"))
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "wb") as f:
        f.write(data)
    mpath = os.path.join(mod_dir, "mod.json")
    if os.path.exists(mpath):
        with open(mpath, "r", encoding="utf-8") as f:
            man = json.load(f)
    else:
        man = {"name": mod_name, "description": "Animations made in Blender.",
               "dependencies": [{"id": "v1", "minVersion": V1_MIN_VERSION}], "actions": []}
    # ReOMP's Mod Manager needs a version and installs a higher one as an update: each export to the same mod
    # adds 1 to the last part
    old = str(man.get("version", ""))
    ver = [1, 0, 0]
    if old:
        ver = ([int(x) if x.isdigit() else 0 for x in old.split(".")] + [0, 0, 0])[:3]
        ver[2] += 1
    version = "%d.%d.%d" % tuple(ver)
    man = dict([("name", man.get("name", mod_name)), ("description", man.get("description", "Animations made in Blender.")),
                ("version", version)] + [(k, v) for k, v in man.items() if k not in ("name", "description", "version")])
    man.setdefault("actions", [])
    man["actions"] = [a for a in man["actions"] if not (a.get("typeId") == "v1/register-custom-resource-action"
                                                       and a.get("payload", {}).get("path", "").lower() == game_path)]
    man["actions"].append({"typeId": "v1/register-custom-resource-action",
                           "payload": {"path": game_path, "srcPath": game_path}})
    if not any(d.get("id") == "v1" for d in man.get("dependencies", [])):
        man.setdefault("dependencies", []).append({"id": "v1"})
    for d in man["dependencies"]:
        d.setdefault("minVersion", V1_MIN_VERSION if d.get("id") == "v1" else "0.0.0")
    with open(mpath, "w", encoding="utf-8") as f:
        json.dump(man, f, indent=2)
    # the package to import in the Mod Manager: one top folder named with the mod id
    import zipfile
    mod_id = os.path.basename(os.path.normpath(mod_dir))
    zpath = os.path.join(os.path.dirname(os.path.normpath(mod_dir)), "%s-%s.zip" % (mod_id, version))
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for root, _, files in os.walk(mod_dir):
            for fn in files:
                full = os.path.join(root, fn)
                z.write(full, os.path.join(mod_id, os.path.relpath(full, mod_dir)).replace(os.sep, "/"))
    return dest, zpath


# ----------------------------------------------------------------------------------------------
# Blender part
# ----------------------------------------------------------------------------------------------

try:
    import bpy
    from bpy.props import StringProperty, BoolProperty
    from bpy_extras.io_utils import ImportHelper
    from mathutils import Matrix
except ImportError:  # running outside Blender (tests)
    bpy = None

if bpy:

    def _mat(m):
        return Matrix([list(r) for r in m])

    _HELPER = ("driven", "peg", "weapon", "sheath", "attach", "impact")

    def _display_targets(bones):
        """For each bone, the joint(s) its Blender bone should point at: the main child chain."""
        kids = [[] for _ in bones]
        for i, b in enumerate(bones):
            if b["parent"] >= 0:
                kids[b["parent"]].append(i)
        desc = [0] * len(bones)
        for i in reversed(range(len(bones))):
            for k in kids[i]:
                desc[i] += 1 + desc[k]
        out = []
        for i, b in enumerate(bones):
            c = [k for k in kids[i] if not any(h in bones[k]["name"].lower() for h in _HELPER)]
            sided = lambda k: bones[k]["name"].lower().startswith(("left", "right"))
            if not sided(i) and any(not sided(k) for k in c):
                c = [k for k in c if not sided(k)]
            best = max((desc[k] for k in c), default=-1)
            out.append([k for k in c if desc[k] == best])
        return out

    def display_corrections(bones):
        """Per bone, a rotation C (Blender space, 4x4) so that game_world @ C points the bone along its chain.

        Only the Blender bone's display changes: import and export put C back, so the game sees the same
        bone frames and the mesh deforms the same."""
        G = [_mat(game_to_blender(row_to_col(b["world"]))) for b in bones]
        targets = _display_targets(bones)
        corr, length, ydir = [], [], []
        for i, b in enumerate(bones):
            head = G[i].to_translation()
            y = G[i].to_3x3().col[1].normalized()
            d, ln = None, 0.0
            if targets[i]:
                t = sum((G[k].to_translation() for k in targets[i]), head * 0) / len(targets[i])
                if (t - head).length > 1e-3:
                    d, ln = (t - head).normalized(), (t - head).length
            if d is None:                                      # end of a chain: carry on the parent's direction
                p = b["parent"]
                d = ydir[p] if p >= 0 else y
                ln = max(0.3 * length[p], 0.005) if p >= 0 else 0.02
            q = y.rotation_difference(d)
            N = Matrix.Translation(head) @ (q.to_matrix() @ G[i].to_3x3()).to_4x4()
            C = G[i].inverted() @ N
            corr.append(C)
            length.append(ln)
            ydir.append(d)
        return G, corr, length

    def _corr(obj, n):
        flat = obj.get("lswtss_corr")
        if not flat or len(flat) != 16 * n:
            return [Matrix.Identity(4) for _ in range(n)]
        return [Matrix([list(flat[i * 16 + r * 4:i * 16 + r * 4 + 4]) for r in range(4)]) for i in range(n)]

    def build_armature(context, bones, name):
        arm = bpy.data.armatures.new(name)
        obj = bpy.data.objects.new(name, arm)
        context.collection.objects.link(obj)
        context.view_layer.objects.active = obj
        G, corr, length = display_corrections(bones)
        bpy.ops.object.mode_set(mode="EDIT")
        ebs = []
        for i, b in enumerate(bones):
            eb = arm.edit_bones.new(b["name"])
            eb.head = (0, 0, 0)
            eb.tail = (0, length[i], 0)
            eb.matrix = G[i] @ corr[i]
            ebs.append(eb)
        for b, eb in zip(bones, ebs):
            if b["parent"] >= 0:
                eb.parent = ebs[b["parent"]]
        bpy.ops.object.mode_set(mode="OBJECT")
        obj["lswtss_bones"] = [b["name"] for b in bones]
        obj["lswtss_corr"] = [v for C in corr for r in C for v in r]
        arm.display_type = "OCTAHEDRAL"
        obj.show_in_front = True
        return obj

    def build_meshes(context, arm_obj, bones, parts, name):
        """One mesh object per model piece, bound to the armature by the game's skin weights."""
        names = [b["name"] for b in bones]
        objs = []
        shown_rigid = set()
        for part in parts:
            if part["rigid"] and sum(p[1] for p in part["pos"]) / len(part["pos"]) < -0.005:
                continue                                         # break-apart copies are laid out below the ground
            if not part["rigid"]:
                # a few low-detail pieces number their bones through a palette that isn't decoded yet: their weights
                # point at bones far from the piece. Leave those out rather than bind them to the wrong bones.
                cx = [sum(c) / len(c) for c in zip(*part["pos"])]
                tw, jx = 0.0, [0.0, 0.0, 0.0]
                for bs, ws in zip(part["bones"], part["weights"]):
                    for b, w in zip(bs, ws):
                        if w > 0 and b < len(bones):
                            tw += w
                            for c in range(3):
                                jx[c] += w * bones[b]["world"][12 + c]
                if tw and sum((jx[c] / tw - cx[c]) ** 2 for c in range(3)) ** 0.5 > 0.12:
                    continue
            verts = [(x, z, y) for (x, y, z) in part["pos"]]          # game y-up -> Blender z-up (mirror z)
            faces = [(a, c, b) for (a, b, c) in part["tris"]]        # the mirror flips the winding
            me = bpy.data.meshes.new("%s_part%d" % (name, part["index"]))
            me.from_pydata(verts, [], faces)
            for layer, uvs in (("UV0", part["uv0"]), ("UV1", part["uv1"])):
                if not uvs:
                    continue
                ul = me.uv_layers.new(name=layer)
                co = []
                for poly in me.polygons:
                    for li in poly.loop_indices:
                        u, v = uvs[me.loops[li].vertex_index]
                        co += [u, 1.0 - v]
                ul.data.foreach_set("uv", co)
            me.validate()
            me.update()
            ob = bpy.data.objects.new(me.name, me)
            context.collection.objects.link(ob)
            groups = {}
            if part["rigid"]:
                # rigid piece (droid bodies): hang it on the bone whose joint is nearest to the piece's centre
                cx = [sum(c) / len(c) for c in zip(*part["pos"])]
                cand = [i for i, b in enumerate(bones) if b["parent"] >= 0 and b["name"] not in ("AttachedCharacter",)]
                best = min(cand, key=lambda i: sum((bones[i]["world"][12 + c] - cx[c]) ** 2 for c in range(3)))
                vg = groups[best] = ob.vertex_groups.new(name=names[best])
                vg.add(list(range(len(part["pos"]))), 1.0, "REPLACE")
                ob.name = "%s_%s_part%d" % (name, names[best], part["index"])
                if best in shown_rigid:                          # alternatives on the same bone (astromech tops): show one
                    ob.hide_set(True)
                    ob.hide_render = True
                shown_rigid.add(best)
            for vi, (bs, ws) in enumerate(zip(part["bones"], part["weights"])):
                for b, w in zip(bs, ws):
                    if w <= 0 or b >= len(names):
                        continue
                    vg = groups.get(b)
                    if vg is None:
                        vg = groups[b] = ob.vertex_groups.new(name=names[b])
                    vg.add([vi], w, "ADD")
            ob.parent = arm_obj
            if groups:
                mod = ob.modifiers.new("Armature", "ARMATURE")
                mod.object = arm_obj
            objs.append(ob)
        return objs

    def apply_animation(obj, bones, anim, action_name, source=""):
        if anim.nodes != len(bones):
            raise FormatError("The animation drives %d bones but the skeleton has %d. Pick the skeleton of the "
                              "rig it was made for (%s)." % (anim.nodes, len(bones), anim.rig))
        obj.animation_data_create()
        act = bpy.data.actions.new(action_name)
        obj.animation_data.action = act
        rest_local = [row_to_col(b["local"]) for b in bones]
        rest_local_b = [_mat(game_to_blender(m)) for m in rest_local]
        corr = _corr(obj, len(bones))
        names = [b["name"] for b in bones]
        keys = list(range(anim.keys))
        frames = [anim.first + k / anim.ratio if anim.ratio else k for k in keys]   # key -> game frame
        loc = {n: [[], [], []] for n in names}
        rot = {n: [[], [], [], []] for n in names}
        scl = {n: [[], [], []] for n in names}
        for k in keys:
            vals = anim.values(k)
            for i, n in enumerate(names):
                m = _mat(game_to_blender(local_matrix(vals[i], rest_local[i])))
                basis = corr[i].inverted() @ rest_local_b[i].inverted() @ m @ corr[i]
                t, q, sc = basis.decompose()
                for c in range(3):
                    loc[n][c].append(t[c])
                    scl[n][c].append(sc[c])
                for c in range(4):
                    rot[n][c].append(q[c])
        for n in names:
            pb = obj.pose.bones[n]
            pb.rotation_mode = "QUATERNION"
            chans_all = [("location", loc[n]), ("rotation_quaternion", rot[n])]
            if anim.curves == 9:
                chans_all.append(("scale", scl[n]))
            for path, chans in chans_all:
                for c, vs in enumerate(chans):
                    fc = act.fcurves.new('pose.bones["%s"].%s' % (n, path), index=c, action_group=n)
                    fc.keyframe_points.add(len(frames))
                    co = []
                    for f, v in zip(frames, vs):
                        co += [f, v]
                    fc.keyframe_points.foreach_set("co", co)
                    for kp in fc.keyframe_points:
                        kp.interpolation = "LINEAR"
                    fc.update()
        act["lswtss_source"] = source
        act["lswtss_first"] = anim.first
        act["lswtss_ratio"] = anim.ratio
        act["lswtss_rig"] = anim.rig
        sc = bpy.context.scene
        sc.frame_start, sc.frame_end = 0, max(0, int(round(frames[-1])))
        sc.render.fps = 30
        return act

    def _find_skeleton(an4_path, rig):
        """Look upward from the animation for the minifig or astromech skeleton in the same extracted tree."""
        cand = ["chars/super_character/super_minifig/super_minifig_dx11.ghg",
                "chars/super_character/super_minifig/super_minifig_skeleton_dx11.ghg"]
        if "R2" in rig.upper() or "ASTROMECH" in rig.upper():
            cand.insert(0, "chars/super_character/super_astromech/super_astromech_dx11.ghg")
        d = os.path.dirname(os.path.abspath(an4_path))
        while True:
            for c in cand:
                p = os.path.join(d, *c.split("/"))
                if os.path.exists(p):
                    return p
            nd = os.path.dirname(d)
            if nd == d:
                return ""
            d = nd

    class IMPORT_OT_lswtss_an4(bpy.types.Operator, ImportHelper):
        """Import a LEGO Skywalker Saga animation (.an4) onto a game skeleton"""
        bl_idname = "import_anim.lswtss_an4"
        bl_label = "Import LSWTSS animation (.an4)"
        bl_options = {"REGISTER", "UNDO"}
        filename_ext = ".an4"
        filter_glob: StringProperty(default="*.an4", options={"HIDDEN"})
        meshes: BoolProperty(name="Meshes", default=True,
                             description="When a new armature is built, also import the model's meshes bound to it")
        skeleton: StringProperty(name="Skeleton (.ghg)", subtype="FILE_PATH",
                                 description="Model with the skeleton. Empty: use the selected game armature, "
                                             "or find the minifig/astromech skeleton next to the animation")

        def execute(self, context):
            try:
                anim = Animation(open(self.filepath, "rb").read())
                obj = context.active_object
                if not (obj and obj.type == "ARMATURE" and "lswtss_bones" in obj and len(obj["lswtss_bones"]) == anim.nodes) or self.skeleton:
                    sk = bpy.path.abspath(self.skeleton) if self.skeleton else _find_skeleton(self.filepath, anim.rig)
                    if not sk:
                        raise FormatError("Choose the skeleton model (.ghg) for rig '%s'" % anim.rig)
                    obj, bones, _ = import_character(context, sk, self.meshes)
                else:
                    bones = read_skeleton(open(obj["lswtss_skeleton"], "rb").read())
                name = os.path.basename(self.filepath).replace("_dx11.an4", "")
                apply_animation(obj, bones, anim, name, self.filepath)
            except (FormatError, OSError, struct.error) as ex:
                self.report({"ERROR"}, str(ex))
                return {"CANCELLED"}
            self.report({"INFO"}, "Imported %s (%d keys on %d bones)" % (name, anim.keys, anim.nodes))
            return {"FINISHED"}

    def import_character(context, path, meshes=True):
        data = open(path, "rb").read()
        bones = read_skeleton(data)
        name = os.path.splitext(os.path.basename(path))[0]
        obj = build_armature(context, bones, name)
        obj["lswtss_skeleton"] = path
        n = 0
        if meshes:
            try:
                droid = not any(b["name"].lower() == "hips" for b in bones)
                n = len(build_meshes(context, obj, bones, read_meshes(data, include_rigid=droid), name))
            except FormatError:
                n = 0
        return obj, bones, n

    class IMPORT_OT_lswtss_ghg_skeleton(bpy.types.Operator, ImportHelper):
        """Import a LEGO Skywalker Saga model (.ghg): its skeleton as an armature and its meshes bound to it"""
        bl_idname = "import_scene.lswtss_ghg_skeleton"
        bl_label = "Import LSWTSS character (.ghg)"
        bl_options = {"REGISTER", "UNDO"}
        filename_ext = ".ghg"
        filter_glob: StringProperty(default="*.ghg", options={"HIDDEN"})
        meshes: BoolProperty(name="Meshes", default=True, description="Also import the model's meshes, bound to the bones")

        def execute(self, context):
            try:
                obj, bones, n = import_character(context, self.filepath, self.meshes)
            except (FormatError, OSError, struct.error) as ex:
                self.report({"ERROR"}, str(ex))
                return {"CANCELLED"}
            self.report({"INFO"}, "%d bones, %d mesh pieces" % (len(bones), n))
            return {"FINISHED"}


    def _to_game(m):
        """Blender 4x4 (mathutils) -> game-space column matrix as nested lists."""
        return game_to_blender([list(r) for r in m])          # the y/z swap is its own inverse

    def template_times(template):
        """Game frame of each key of the original animation (where import put them)."""
        return [template.first + k / template.ratio if template.ratio else float(k) for k in range(template.keys)]

    def sample_action(context, obj, names, times=None):
        """samples[frame][bone] = [tx, ty, tz, rx, ry, rz] in game space, from the armature's current action."""
        sc = context.scene
        keep = sc.frame_current
        prev = [None] * len(names)
        corr = _corr(obj, len(names))
        parent_ix = [names.index(obj.pose.bones[n].parent.name) if obj.pose.bones[n].parent else -1 for n in names]
        out = []
        for f in (times if times is not None else range(sc.frame_start, sc.frame_end + 1)):
            sc.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
            row = []
            for i, n in enumerate(names):
                pb = obj.pose.bones[n]
                local = pb.parent.matrix.inverted() @ pb.matrix if pb.parent else pb.matrix
                p = parent_ix[i]
                local = (corr[p] if p >= 0 else Matrix.Identity(4)) @ local @ corr[i].inverted()   # undo the display turn
                m = flip_z(_to_game(local))                          # model space -> curve space
                R = [[m[r][c] for c in range(3)] for r in range(3)]
                for c in range(3):                                   # drop any scale
                    ln = math.sqrt(sum(R[r][c] ** 2 for r in range(3))) or 1.0
                    for r in range(3):
                        R[r][c] /= ln
                eul = euler_xyz_from_matrix(R, prev[i])
                prev[i] = eul
                row.append([m[0][3], m[1][3], m[2][3]] + list(eul))
            out.append(row)
        sc.frame_set(keep)
        return out

    class EXPORT_OT_lswtss_an4(bpy.types.Operator):
        """Export the active game armature's animation to the game: a mod that patches one game animation as the
        game unpacks it (the game doesn't play a replaced .an4 file)"""
        bl_idname = "export_anim.lswtss_an4"
        bl_label = "Export LSWTSS animation (mod)"
        bl_options = {"REGISTER"}
        directory: StringProperty(name="Mods folder", subtype="DIR_PATH",
                                  description="Folder to create the mod and its zip in. Not the game's mods folder: "
                                              "the Mod Manager installs the zip there")
        original: StringProperty(name="Animation to replace (.an4)", subtype="FILE_PATH",
                                 description="The extracted game file this animation replaces. "
                                             "Default: the file the action was imported from")
        mod_name: StringProperty(name="Mod name", default="blender-animations",
                                 description="Mod folder name; exporting again to the same mod adds or updates files")

        def invoke(self, context, event):
            obj = context.active_object
            act = obj.animation_data.action if obj and obj.animation_data else None
            if act and not self.original:
                self.original = act.get("lswtss_source", "")
            context.window_manager.fileselect_add(self)
            return {"RUNNING_MODAL"}

        def draw(self, context):
            self.layout.prop(self, "mod_name")
            self.layout.prop(self, "original")

        def execute(self, context):
            obj = context.active_object
            try:
                if not (obj and obj.type == "ARMATURE" and "lswtss_bones" in obj):
                    raise FormatError("Select an armature imported with this add-on")
                if not self.original or not os.path.exists(bpy.path.abspath(self.original)):
                    raise FormatError("Choose the original game animation (.an4) this one replaces")
                src = bpy.path.abspath(self.original)
                game_path = game_path_of(src)
                if not game_path:
                    raise FormatError("The original must be a file from extract-game-files (inside its 'files' folder), "
                                      "so its game path is known")
                data = open(src, "rb").read()
                template = Animation(data)
                names = list(obj["lswtss_bones"])
                if template.nodes != len(names):
                    raise FormatError("That animation drives %d bones, this armature has %d" % (template.nodes, len(names)))
                # same keys, length and timing as the original: the game plays the clip for its own length,
                # and an animation with fewer keys holds its last pose (or never moves) in the game
                samples = sample_action(context, obj, names, template_times(template))
                corr = _corr(obj, len(names))
                rest = []
                for i, n in enumerate(names):
                    b = obj.data.bones[n]
                    rl = b.parent.matrix_local.inverted() @ b.matrix_local if b.parent else b.matrix_local
                    if b.parent:
                        rl = corr[names.index(b.parent.name)] @ rl
                    m = flip_z(_to_game(rl @ corr[i].inverted()))
                    rest.append([m[0][3], m[1][3], m[2][3]] +
                                list(euler_xyz_from_matrix([[m[r][c] for c in range(3)] for r in range(3)])))
                edits, skipped = plan_patch(template, samples, rest, names)
                if not edits:
                    raise FormatError("Nothing the game can use changed. " + (
                        "These moves aren't keyed in the original, so they can't be added: " + ", ".join(skipped[:12])
                        if skipped else "The action matches the original."))
                out = patch_curves(data, edits)
                Animation(out)                                   # read it back before writing anything
                acts = patch_actions(data, out, game_path)
                mod_dir = os.path.join(bpy.path.abspath(self.directory), self.mod_name)
                dest, zpath = write_patch_mod(mod_dir, self.mod_name, game_path, acts)
            except (FormatError, OSError, struct.error, ValueError) as ex:
                self.report({"ERROR"}, str(ex))
                return {"CANCELLED"}
            if skipped:
                # the app must say when something won't reach the game
                self.report({"WARNING"}, "%d moves aren't keyed in the original and were left out (only curves the "
                            "original animates can change): %s%s" % (len(skipped), ", ".join(skipped[:10]),
                                                                       " ..." if len(skipped) > 10 else ""))
            self.report({"INFO"}, "Changed %d curves of %s. Import %s in the Mod Manager" % (len(edits), game_path, zpath))
            return {"FINISHED"}

    def _menu_export(self, context):
        self.layout.operator(EXPORT_OT_lswtss_an4.bl_idname, text="LSWTSS animation (mod)")

    def _menu(self, context):
        self.layout.operator(IMPORT_OT_lswtss_ghg_skeleton.bl_idname, text="LSWTSS character (.ghg)")
        self.layout.operator(IMPORT_OT_lswtss_an4.bl_idname, text="LSWTSS animation (.an4)")

    _classes = (IMPORT_OT_lswtss_an4, IMPORT_OT_lswtss_ghg_skeleton, EXPORT_OT_lswtss_an4)

    def register():
        for c in _classes:
            bpy.utils.register_class(c)
        bpy.types.TOPBAR_MT_file_import.append(_menu)
        bpy.types.TOPBAR_MT_file_export.append(_menu_export)

    def unregister():
        bpy.types.TOPBAR_MT_file_import.remove(_menu)
        bpy.types.TOPBAR_MT_file_export.remove(_menu_export)
        for c in reversed(_classes):
            bpy.utils.unregister_class(c)
