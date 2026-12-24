# Character animation files (.an4 / .clip) — research notes

Status: R2-D2 (ANIE, type-6 keys) decodes and poses correctly; minifig layouts and the Euler order still to verify. Goal: import/export game animations in Blender.

## Where the files are
- `GAME*.DAT` hold ~15,600 `*_dx11.an4` (keyframe data) and ~21,000 `*.clip` (how an animation is played).
  A clip and its an4 usually share a name (`idle.clip` + `idle_dx11.an4`); some clips reuse another clip's an4.
- A character picks its animation set through `<name>_animation.pod_baked`, which its prefab points to.
- Shared minifig movement: `chars/sharedanims/sharedanims_minifig/` (2,113 an4), e.g. `basic_male_minifig/idle_dx11.an4`.
- Skeletons are in the character's GHG (LOGH block, read by `tools/minifig-viewer/model.js` `parseSkeleton`):
  minifig `chars/super_character/super_minifig/super_minifig_skeleton_dx11.ghg`,
  astromech `chars/super_character/super_astromech/super_astromech_dx11.ghg` (16 bones: Character, Body, LegR, FootR, LegPegR,
  LegR_Extend, LegL, FootL, LegPegL, LegL_Extend, LegC, FootC, Panel, Neck, Head, AttachedCharacter).

## Getting files out
`tools/anim-research/extract-anims.bat` (Windows, read-only) lists every DAT entry into `anim-research/all-files.tsv` and copies
entries matching `$pattern` still packed (`raw/<path>.raw`, sizes in `copied.tsv`). `unpack.js` unpacks them with the viewer's
`gamedat.js` (needs `ooz_wasm.js`, built by `tools/minifig-viewer/ooz-wasm/build.sh`).

## .an4 layout
- Standard resource header (`.CC4HSERHSER`, big-endian length at 0, self path, id, load list).
- Body: u32 0x14..0x16 (version), u32 size, …, a 4x4 identity matrix at body+0x90, u32 at body+0xd4 = offset of the anim block (0xe0).
- Body ends with the animation name and rig name (`Walk\0InstanceX_R2D2\0`, `Celebrate\0Face\0`).
- Byte order varies per file: most are big-endian, some little-endian (R2 `walk`, `hover`). Body byte 0 is 0x16 when little-endian.

### Anim block (NuAnimHeader, version tag `ANIA`..`ANIE`, current `ANIE`)
Field names from the game's serializer at 0x1402375d0 (LEGOSTARWARSSKYWALKERSAGA_DX11.exe):
| off | type | name | R2 walk |
|---|---|---|---|
| 0x00 | u32 | m_AnimHeaderVersion (`ANIE`) | |
| 0x04 | u16 | m_NumNodes | 16 (= skeleton bones) |
| 0x06 | u16 | m_NumFrames | 31 (run 101, idle2 677, static 1) |
| 0x08 | u16 | m_CurveGroupSize | 100 |
| 0x0a | u16 | m_OriginalNumFramesOLD | 0 |
| 0x0c | u16 | m_NumCurves | 6 |
| 0x0e | u16 | m_FirstFrameOLD | 0xffff |
| 0x10 | u8 ×4 | m_EndFrames, m_NumShortIntegers, m_FixedUp, m_MiscFlags | 0,0,0,0xe6 |
| 0x14 | u16 | m_TotalNumFrames (file has 2 more bytes here; check) | |
| 0x1c? | f32 ×2 | m_ConstantBase, m_ConstantScale | -0.0952, 8.8e-6 |
| | f32 ×2 | m_CompressionRatio, m_fFirstFrame (only if m_MiscFlags & 0x80) | |
Then (in the file, offsets from the block start at +0x24…): sections for m_KeysNeeded/u16 table, m_Constants, m_KeyTypes,
per-curve `Scale`,`Min` f32 pairs (walk: 25 pairs), key data, m_TangentKeys, m_CurvesetFlags (one byte per node, e.g. 03/02).
Key encodings named by the game: `Key064` (a,b,c,d), `KeyShort[4]`, `Key1648[4]`, `Key32Bit[4]`, `packedQuat4[4]`.
Array serializer: 0x140237782 (version checks `ANIA`/`ANID`/`ANIE`).

## Next
Find the runtime sampler (the code that turns KeyTypes + key data into bone rotations/translations), decode R2 walk,
check it by drawing R2 on his skeleton, then write the Blender importer/exporter.

## Decoding (verified on R2-D2 idle, walk, celebrate, deactivated)
Credit: the ANI-E block keeps the ANI-D layout that TTGames-Workshop by Loomirr and contributors (https://github.com/Loomirr/TTGames-Workshop, `formats/cu3`)
documented for older LEGO games; their ANI-D sampler was the starting point. Offsets from the `ANIE` tag:
- +4: u16 nodes, keys, stride (bytes per key group), old frames, curves, old first.
- +17 u8 integer-constant count, +19 u8 flags, +22 u16 frames, +28 f32 minimum, scale, +36 u32 x9 section offsets,
  +72 f32 ratio, first frame. key position = (frame - first) * ratio.
- Sections: [0] (scale, min) f32 pairs for every animated curve, [1] constants, [2] u16 type per node x curve,
  [3] key groups (stride bytes each, 4 keys per group), [4] u8 per node: bit 2 = translation active, bit 1 = rotation active.
- Curves per node (6): tx ty tz, then Euler rx ry rz (radians).
- The curves live in a z-mirrored copy of the model space: local = F * (T(tx,ty,tz) * Rz*Ry*Rx) * F with F = diag(1,1,-1)
  (column vectors). Evidence: on the minifig, bind offsets with +z are keyed with -z (LeftIndexFinger1 +0.021 / -0.021,
  toes -0.022 / +0.022) and x rotations have the opposite sign of the bind pose (LeftForeArm bind +47 deg, idle -41.8).
  Without F the knees and elbows bend backwards and the index and pinky fingers swap sides. TTGames-Workshop applies the
  same reflection to ANI-D curves (Euler(-rx, -ry, rz)).
- The GHG joint record (76 bytes after the name) starts with a 4x4 orient matrix (also z-mirrored relative to the bind
  pose) and a 3-float locator. Animation node flags seen on TSS minifigs are only 1 and 2, so the orient matrix is not
  applied on top of the curves.
- Type word: with flags & 0x20 the low 15 bits are the type and bit 15 = stepped. 14 = 0, 15 = 1,
  >= 16 = constant `type * scale + minimum`, 6 = u32 per group: low byte value + four 6-bit blend positions,
  7 = four u16: value + 12-bit blends. value = (v0 + (v1 - v0) * blend[key % 4]) * curve scale + curve min,
  v1 = the next group's value.
- Checked: decoded translations equal the skeleton's local bind offsets; R2 poses render correctly (`render_r2.py`).

## Getting an edited animation into the game (tested 2026-12-24)

- A replacement .an4 registered as a mod file (v1 register-custom-resource) is requested and read (the first pose
  shows) but never plays. Appending a new block left the default pose; moving later data crashed.
- The same edit as same-length `asset-replacement/patch` actions on the game's own file plays correctly.
  So edits must keep the file's size: re-encode only curves the original keys (`patch_curves`).
- Open question for asset-replacement: why a served .an4 doesn't play (the game may read animation data again
  from the archive position).
