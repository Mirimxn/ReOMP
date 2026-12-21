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
    "version": (0, 2, 0),
    "blender": (3, 6, 0),
    "location": "File > Import",
    "description": "Import game characters (.ghg: skeleton + skinned meshes) and animations (.an4)",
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


class Animation:
    """ANI-E block of an .an4 file. Sample with values(key) -> per node [tx, ty, tz, rx, ry, rz]."""

    def __init__(self, data):
        body = _resource_body(data)
        e = "<" if body[0] in (0x14, 0x15, 0x16) and body[1] == 0 else ">"
        at = struct.unpack_from(e + "I", body, 0xD4)[0]
        tag = b"ANIE" if e == ">" else b"EINA"
        if body[at:at + 4] != tag:
            at = body.find(tag)
            if at < 0:
                raise FormatError("No ANI-E animation block in this file")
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


def local_matrix(values, rest_local_col):
    """Column-vector local matrix (game space) from sampled [tx,ty,tz,rx,ry,rz,sx,sy,sz]; None keeps rest."""
    tx, ty, tz, rx, ry, rz = values[:6]
    sx, sy, sz = (list(values[6:9]) + [None] * 3)[:3]
    m = [row[:] for row in rest_local_col]
    if rx is not None and ry is not None and rz is not None:
        R = euler_xyz_matrix(rx, ry, rz)
        scl = [1.0 if v is None else v for v in (sx, sy, sz)]
        for r in range(3):
            for c in range(3):
                m[r][c] = R[r][c] * scl[c]
    for r, v in enumerate((tx, ty, tz)):
        if v is not None:
            m[r][3] = v
    return m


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

    def build_armature(context, bones, name):
        arm = bpy.data.armatures.new(name)
        obj = bpy.data.objects.new(name, arm)
        context.collection.objects.link(obj)
        context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode="EDIT")
        ebs = []
        for b in bones:
            eb = arm.edit_bones.new(b["name"])
            eb.head = (0, 0, 0)
            eb.tail = (0, 0.02, 0)
            eb.matrix = _mat(game_to_blender(row_to_col(b["world"])))
            ebs.append(eb)
        for b, eb in zip(bones, ebs):
            if b["parent"] >= 0:
                eb.parent = ebs[b["parent"]]
        bpy.ops.object.mode_set(mode="OBJECT")
        obj["lswtss_bones"] = [b["name"] for b in bones]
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

    def apply_animation(obj, bones, anim, action_name):
        if anim.nodes != len(bones):
            raise FormatError("The animation drives %d bones but the skeleton has %d. Pick the skeleton of the "
                              "rig it was made for (%s)." % (anim.nodes, len(bones), anim.rig))
        obj.animation_data_create()
        act = bpy.data.actions.new(action_name)
        obj.animation_data.action = act
        rest_local = [row_to_col(b["local"]) for b in bones]
        rest_local_b = [_mat(game_to_blender(m)) for m in rest_local]
        names = [b["name"] for b in bones]
        frames = list(range(anim.keys))
        loc = {n: [[], [], []] for n in names}
        rot = {n: [[], [], [], []] for n in names}
        scl = {n: [[], [], []] for n in names}
        for k in frames:
            vals = anim.values(k)
            for i, n in enumerate(names):
                m = _mat(game_to_blender(local_matrix(vals[i], rest_local[i])))
                basis = rest_local_b[i].inverted() @ m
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
        act["lswtss_first"] = anim.first
        act["lswtss_ratio"] = anim.ratio
        act["lswtss_rig"] = anim.rig
        sc = bpy.context.scene
        sc.frame_start, sc.frame_end = 0, anim.keys - 1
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
                apply_animation(obj, bones, anim, name)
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

    def _menu(self, context):
        self.layout.operator(IMPORT_OT_lswtss_ghg_skeleton.bl_idname, text="LSWTSS character (.ghg)")
        self.layout.operator(IMPORT_OT_lswtss_an4.bl_idname, text="LSWTSS animation (.an4)")

    _classes = (IMPORT_OT_lswtss_an4, IMPORT_OT_lswtss_ghg_skeleton)

    def register():
        for c in _classes:
            bpy.utils.register_class(c)
        bpy.types.TOPBAR_MT_file_import.append(_menu)

    def unregister():
        bpy.types.TOPBAR_MT_file_import.remove(_menu)
        for c in reversed(_classes):
            bpy.utils.unregister_class(c)
