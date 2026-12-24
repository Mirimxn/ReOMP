# Blender add-on: LEGO Skywalker Saga animations

`io_lswtss_anim.py` imports game characters (`.ghg`: skeleton plus meshes bound to it with the game's skin weights)
and animations (`.an4`) into Blender.
Status: import and export (as a mod that replaces a game animation). Export not yet tested in the game.

## Credit

The animation decoding builds on [TTGames-Workshop](https://github.com/Loomirr/TTGames-Workshop) by Loomirr and its
contributors, who documented the ANI-D layout and sampler of older TT Games LEGO titles. This game's ANI-E data keeps
that layout. Format notes: [`notes/omp/an4-format.md`](../../notes/omp/an4-format.md).

## Use

1. Get unpacked game files: run `tools/anim-research/extract-game-files.bat` (Windows) and type part of a path,
   for example `basic_male_minifig` or `r2d2`. Files land in `extracted/files/` next to the script, in the game's
   folder layout, with the minifig and astromech skeletons.
2. Blender: Edit > Preferences > Add-ons > Install from disk, pick `io_lswtss_anim.py`, enable it.
3. File > Import > **LSWTSS character (.ghg)**: the armature and the model's meshes, already bound to it
   (vertex groups named after the bones, Armature modifier). Try `super_minifig_dx11.ghg`.
4. File > Import > **LSWTSS animation (.an4)**: with a game armature selected, the animation is added to it as a new
   action. With nothing selected it imports the character first: the minifig body (or the astromech for R2 rigs) found
   in the same extracted tree, or the `.ghg` picked in the import options.

Meshes: skinned pieces use the game's weights (up to 4 bones per vertex). Detail levels are skipped (the most detailed
copy of each piece is kept). Droids' rigid pieces hang on the nearest bone; alternative tops are imported hidden.
A few low-detail pieces number their bones through a palette that isn't decoded yet; those are left out.
UV0 and UV1 are imported; materials and textures are not yet.

Each key becomes one frame (scene at 30 fps). Game space (y up) is converted to Blender's z up.
Supported: 6-curve (move + rotate) and 9-curve (with scale) skeletal animations, key types 6 and 7.

## Animate and export

1. Import the character and the animation you want to replace (or any animation of the same rig as a starting point).
2. Animate in Pose Mode: select bones, rotate/move them, press I to insert keyframes. Keep the scene frame range
   (Output properties) on the frames you want; the game plays 30 frames per second.
3. File > Export > **LSWTSS animation (mod)**. Pick a folder (for example the game's `mods` folder), a mod name and the
   original `.an4` to replace (filled in from the imported action). It writes `<mod name>/mod.json` and the new file at
   the game's path. Exporting again into the same mod adds or updates files.

How it is written: every frame becomes a key. Each bone gets its 6 curves back in game space (move x/y/z, then X, Y, Z
angles in the game's order); unmoving curves become rest-pose or constant entries, moving ones the game's 8-bit
"type 6" keys (an anchor per 4 frames plus 6-bit blends; anchors are chosen to minimise the error, typically under
0.5 degrees). The new block is added to the end of a copy of the original file and its record is pointed at it, so the
rest of the file (other actors such as the face, names, tree) stays as it was. Lower-detail copies of the body
animation are not written; the game then uses the main one (as in files that have none).

Replacing a shared animation (for example `basic_male_minifig/idle_dx11.an4`) changes it for every character that
uses it. The `.clip` that plays it is not changed; if your animation is much longer or shorter than the original,
events timed in the clip (footsteps, effects) may not line up.

## Changes in 0.4.0

- Fixed: animations were applied without the z mirror the game stores curves in, so knees and elbows bent backwards
  and fingers swapped sides. Animations imported or exported with 0.3 need re-importing with 0.4.
- Bones now point along their chain (legs down, fingers outward). Only the display changes: the add-on keeps a
  per-bone correction on the armature and removes it on export. Re-import characters made with 0.3 to get it.
- Export keeps the original's keys, length and timing: the action is sampled at the original key times
  (where import put them). The game plays a clip for its own length, so an animation with a different
  key count didn't play properly.
- Exported mods carry a `version` (1.0.0, then +1 on the last part each export to the same mod) and a
  `minVersion` for v1, as the ReOMP Mod Manager requires. Export also writes `<mod>-<version>.zip` next to the
  mod folder: import that zip in the Mod Manager (it installs a higher version as an update). Don't export into
  the game's `mods` folder; the manager owns it.

## Changes in 0.5.0

- Export now writes a patch mod (`asset-replacement/patch` actions, mod.json only) instead of a replacement .an4.
  Tested in game: an .an4 served as a mod file loads but never plays (the character freezes on its first frame,
  even with a near-original file), while the same bytes applied as patches while the game unpacks its own file play.
- Limit: only curves the original animation already keys can change (that keeps the file's size, which patches
  need). Export reports every move it had to leave out, with the bone and channel. Pick an original that already
  moves the bones you want to animate.
- Exporting again to the same mod replaces that animation's patches and keeps the others; each export raises the
  version so the Mod Manager installs it as an update.
