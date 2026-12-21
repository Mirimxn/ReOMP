# Blender add-on: LEGO Skywalker Saga animations

`io_lswtss_anim.py` imports game characters (`.ghg`: skeleton plus meshes bound to it with the game's skin weights)
and animations (`.an4`) into Blender.
Status: import only. Export back to the game is the next step.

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
