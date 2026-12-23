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

1. **Pick and read** (manager 0.16.0; 0.17.0: as the game sees it with installed mods — loose copies, installed unpack patches, merged palette; areas without characters hidden; standing characters from `StaticAgentTypesData.prj`, scene UID 1024 + index). Area list from the archive index (`*_population.scene_baked`); for an area, its agent types with their close-up prefab, far-away head and body, palette and atlas cell; a read-only far-away preview of the cell.
2. **Close-up export** (manager 0.17.0). "Edit close up" opens the agent's prefab in the character maker with an export mode for that area: a copy whose name keeps the base's length (last characters replaced by `_` and a code from mod, area and agent) with new IDs, and an `asset-replacement/patch` on the area scene that swaps the UID + close-up handle bytes for the copy's ID and path. Patches from several mods combine; two mods changing the same character in the same area are rejected by asset-replacement. A scene copy placed by another mod (old `corusclone-test`) hides the patch.
3. **Far-away head** (manager 0.20.80, not yet tested in game). "Far-away head…" on a walking or standing character: pick one of the heads the game's agent types use (`chars/population/bulk/attachments/`), previewed on the far-away body with the character's cell. The export copies that head's prefab and `_dx11.model` under a name of the old head's length (`<new head cut>_<3-letter code>`), with the copy's model renamed and new IDs, registered as v1 resources, plus `asset-replacement/patch`es: in the area scene (head name and ID), its `.scene_baked.res` (the head prefab's, model's and `_dx11` model's names and record IDs) and the agent types file (each changed type's entry, from its alias to its head handle). The same is done in every other area where those character types walk with that head. Every character of a changed area wearing the old head changes with it (listed in the editor). Manager 0.20.81: when several characters share the head, "Only <character>" (experimental) leaves the load lists alone and has asset-replacement keep the copy loaded (`asset-replacement/keep-loaded`, 1.3.0); only that type's head handles point at it. Not working in the developer's 2026-12-23 test, though the copy loads. Still to do: optional FBX UV import.
4. **Far-away look.** Pick a cell from the atlas pictures loaded in that area, or paint over the cell with a dropped picture (game header kept). Download the cell as a 128×128 PNG to paint, and a UV template of the far-away head and body to lay over it.
5. **Hide population files from the Characters tab.**

Each stage is tested by rebuilding `corusclone-test` through the tab and comparing it in game with 1.0.14.
