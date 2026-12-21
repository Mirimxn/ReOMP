# Character animation files (.an4 / .clip) — research notes

Status: format partly mapped, keys not decoded yet. Goal: import/export game animations in Blender.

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
