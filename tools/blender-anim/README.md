# Blender add-on: LEGO Skywalker Saga animations

`io_lswtss_anim.py` imports game skeletons (`.ghg`) and animations (`.an4`) into Blender.
Status: import only, first version. Export back to the game is the next step.

## Credit

The animation decoding builds on [TTGames-Workshop](https://github.com/Loomirr/TTGames-Workshop) by Loomirr and its
contributors, who documented the ANI-D layout and sampler of older TT Games LEGO titles. This game's ANI-E data keeps
that layout. Format notes: [`notes/omp/an4-format.md`](../../notes/omp/an4-format.md).

## Use

1. Get unpacked game files: run `tools/anim-research/extract-game-files.bat` (Windows) and type part of a path,
   for example `basic_male_minifig` or `r2d2`. Files land in `extracted/files/` next to the script, in the game's
   folder layout, with the minifig and astromech skeletons.
2. Blender: Edit > Preferences > Add-ons > Install from disk, pick `io_lswtss_anim.py`, enable it.
3. File > Import > **LSWTSS animation (.an4)**. With nothing selected it builds the armature from the skeleton it finds
   in the same extracted tree (minifig, or astromech for R2 rigs); pick a `.ghg` in the import options for others.
   With a game armature selected, the animation is added to it as a new action.
   File > Import > **LSWTSS skeleton (.ghg)** imports just the armature.

Each key becomes one frame (scene at 30 fps). Game space (y up) is converted to Blender's z up.
Supported: 6-curve (move + rotate) and 9-curve (with scale) skeletal animations, key types 6 and 7.
