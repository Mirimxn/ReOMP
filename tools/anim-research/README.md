# Animation research tools

Tools for reading LEGO Star Wars: The Skywalker Saga character animations (`.an4`, `.clip`).
Format notes: [`notes/omp/an4-format.md`](../../notes/omp/an4-format.md).

## Credit

This work builds on [TTGames-Workshop](https://github.com/Loomirr/TTGames-Workshop) by Loomirr and its contributors,
which documents the ANI-D animation layout and sampler used by older TT Games LEGO titles
(`formats/cu3`, `formats/an4`). This game's ANI-E data keeps that layout; their sampler was the starting point for
`anie_sample.py`. Please credit them too if you reuse this decoder.

## Files

| File | What it does |
| --- | --- |
| `extract-anims.bat`, `extract-anims.ps1` | Windows, read-only: lists every file in the game's `GAME*.DAT` archives and copies matching entries (still packed). |
| `extract-minifig-anims.bat` | Same script, copying the shared minifig animations and skeleton. |
| `unpack.js` | Unpacks the copied entries with the minifig viewer's `gamedat.js`. |
| `anie_sample.py` | ANI-E decoder and sampler (type 6 keys verified). |
| `pose.py`, `render_r2.py` | Poses a skeleton from decoded keys and draws R2-D2 as a check. |
| `bindcmp.py` | Compares decoded translations with the skeleton's bind pose. |
| `anie.py`, `body.py`, `fn.sh`, `xref.py`, `skel.js` | Research helpers (header dumps, disassembly of the game's serializer). |
