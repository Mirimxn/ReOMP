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
    "version": (0, 1, 0),
    "blender": (3, 6, 0),
    "location": "File > Import",
    "description": "Import game skeletons (.ghg) and animations (.an4)",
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
        cand = ["chars/super_character/super_minifig/super_minifig_skeleton_dx11.ghg"]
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
                    bones = read_skeleton(open(sk, "rb").read())
                    obj = build_armature(context, bones, os.path.splitext(os.path.basename(sk))[0])
                    obj["lswtss_skeleton"] = sk
                else:
                    bones = read_skeleton(open(obj["lswtss_skeleton"], "rb").read())
                name = os.path.basename(self.filepath).replace("_dx11.an4", "")
                apply_animation(obj, bones, anim, name)
            except (FormatError, OSError, struct.error) as ex:
                self.report({"ERROR"}, str(ex))
                return {"CANCELLED"}
            self.report({"INFO"}, "Imported %s (%d keys on %d bones)" % (name, anim.keys, anim.nodes))
            return {"FINISHED"}

    class IMPORT_OT_lswtss_ghg_skeleton(bpy.types.Operator, ImportHelper):
        """Import the skeleton of a LEGO Skywalker Saga model (.ghg) as an armature"""
        bl_idname = "import_scene.lswtss_ghg_skeleton"
        bl_label = "Import LSWTSS skeleton (.ghg)"
        bl_options = {"REGISTER", "UNDO"}
        filename_ext = ".ghg"
        filter_glob: StringProperty(default="*.ghg", options={"HIDDEN"})

        def execute(self, context):
            try:
                bones = read_skeleton(open(self.filepath, "rb").read())
            except (FormatError, OSError, struct.error) as ex:
                self.report({"ERROR"}, str(ex))
                return {"CANCELLED"}
            obj = build_armature(context, bones, os.path.splitext(os.path.basename(self.filepath))[0])
            obj["lswtss_skeleton"] = self.filepath
            self.report({"INFO"}, "%d bones" % len(bones))
            return {"FINISHED"}

    def _menu(self, context):
        self.layout.operator(IMPORT_OT_lswtss_ghg_skeleton.bl_idname, text="LSWTSS skeleton (.ghg)")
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
