# NPC editor

The Mod Manager's NPC editor tab changes background ("population") characters per area, the way `corusclone-test` 1.0.14 changes the Federal District clone by hand. It exports an ordinary mod whose changes the manager combines with other mods' changes.

## What the game uses (verified with `corusclone-test`)

| Look | Source | How a mod changes it |
| --- | --- | --- |
| Close-up character | The area population scene's `AgentTypeGraph` lightweight handle (e.g. `federal_district_population.scene_baked`) | A renamed copy of the prefab under `chars/population/reomp/` with new IDs, and the scene's handle pointing at it (whole-scene copy, read through the file hooks). |
| Far-away head | `Systems/Population/AgentTypesData.prj` (per agent type), the area scene's bulk head handle, and the area's preload list `*.scene_baked.res` | All three point at a copy with a same-length name (`…clonetroopp2hat`), made as unpack patches (`asset-replacement/patch`); the copy's model is also renamed in the `.res`. Without the `.res` entry the head isn't loaded. |
| Far-away colours | The palette's atlas cell (`CharacterPaletteData.prj`, e.g. `City_Clone_Couruscant` → `popsystem_atlascity` #28) | Paint the cell in the area's atlas picture, or point the palette at another loaded cell. |
| Far-away helmet mapping | UV set 1 and 2 of the bulk head model | Replace the UVs from an FBX with the same vertices in the same order. |
| Arm colours close up | Palette element colours | `population-palette/set`. |

## Stages

1. **Pick and read** (manager 0.16.0). Area list from the archive index (`*_population.scene_baked`); for an area, its agent types with their close-up prefab, far-away head and body, palette and atlas cell; a read-only far-away preview of the cell.
2. **Close-up export.** The current character editor on the chosen agent's prefab, exported as the renamed copy plus a scene handle edit. The manager combines scene handle edits from several mods into one scene copy, like the palette.
3. **Far-away head.** Choose a head from the game's bulk heads; the export makes the same-length copy and the three patches. Optional FBX UV import.
4. **Far-away look.** Pick a cell from the atlas pictures loaded in that area, or paint over the cell with a dropped picture (game header kept).
5. **Hide population files from the Characters tab.**

Each stage is tested by rebuilding `corusclone-test` through the tab and comparing it in game with 1.0.14.
