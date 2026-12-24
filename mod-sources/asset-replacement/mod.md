# Asset Replacement

Routes the game's lookups for mod-supplied game files to the copies in the game folder. It is the only mod that hooks the game's archive file device (`NuFileDeviceDat` create-file and get-position, and the device constructors) and Oodle's `OodleLZ_Decompress`. Other mods use the API below instead of hooking those functions. [Plan](../../plans/mods/asset-replacement.md)

## Manifest action

```json
{ "typeId": "asset-replacement/register", "payload": { "path": "chars/example/example.texture", "srcPath": "files/CHARS/EXAMPLE/EXAMPLE.TEXTURE" } }
```

Declare `{"id": "asset-replacement", "minVersion": "1.0.0"}` as a dependency. `path` is the game resource path; it is compared without case and with `/` separators. `srcPath` is the packaged file relative to the mod folder.

The ReOMP Mod Manager places the file at `path` in the game folder when it installs the mod, keeps any loose original aside and restores it when the mod is removed. At startup this mod only registers the lookup. If nothing is at `path` (an install made without the manager), the packaged file is copied there; an existing file is never deleted or overwritten.

A path belongs to the first mod that registers it. A later registration from another mod is rejected and logged with both mod IDs; the manager blocks such conflicts before deployment.

## Patching files the game reads straight from its archives

Some files never reach the file hooks: the game reads them directly at the position its archive index gives. Examples are the area load lists (`*.scene_baked.res`) and `SYSTEMS/POPULATION` data such as `AgentTypesData.prj` and `CharacterPaletteData.prj`. Registering a copy of such a file does nothing. Change it with a patch instead, applied as the game unpacks the file's compressed chunks:

```json
{ "typeId": "asset-replacement/patch", "payload": { "path": "systems/population/agenttypesdata.prj", "find": "0102…", "replace": "0103…" } }
```

`find` and `replace` are hex strings of the same length (spaces allowed). Every place the `find` bytes appear in an unpacked chunk is overwritten, so make them long enough to be unique (for example a whole resource handle: ID, length and path). `path` names the file for logs. Keeping the length keeps every offset in the file valid; a change that needs a different length can often use a mod file whose path has the same length as the original.

Patches from different mods coexist. A patch whose bytes contain, or are contained in, another mod's patch is rejected and logged with both mod IDs. Each write is logged (the first 20 per patch), and so is each time the named file is unpacked, with whether the bytes were in it. Since 1.2.1 everything this mod logs also goes to `omp-asset-replacement.log` in the game folder. A pattern split across two compressed chunks isn't found; nothing is changed then.

## Keeping a resource loaded (1.3.0, experimental)

```json
{ "typeId": "asset-replacement/keep-loaded", "payload": { "path": "chars/population/bulk/attachments/example.prefab_baked" } }
```

Loads a scene graph resource (a prefab) about five seconds after the game starts and holds a handle to it for the rest of the session. It is for files the game only loads from an area's load list (`*.scene_baked.res`), which a patch can rename but not lengthen: the NPC editor's "only this character" far-away head keeps its head copy loaded this way, while the head it replaces stays in the list for the characters that share it. Each owner gets its own handle; the log (`omp-asset-replacement.log`) shows when loading starts and each change of `loaded` / `fixedUp`. `KeepLoaded(owner, path)` does the same from C#.

## C# API

Reference `omp-lswtss-asset-replacement.dll` with `<Private>false</Private>`. All members are on `OMP.LSWTSS.AssetReplacement`.

| Member | Behaviour |
| --- | --- |
| `InitIfNotInitialized()` | Enables the file hooks. Called by this mod's module; safe to call again. |
| `Register(owner, path, out existingOwner)` | Routes `path` to the game folder's file for `owner`. Returns `false` and the current owner if another owner holds it. Registering again for the same owner succeeds. |
| `Unregister(owner, path)` | Removes `owner`'s registration only. |
| `IsRegistered(path)` | Whether a lookup for `path` is routed. |
| `RegisterModFile(modId, modDirPath, path, srcPath)` | What the manifest action does, for providers that forward their own resource actions. |
| `AddRequestObserver(owner, Action<string> observer)` | Called with the requested path for every file the game opens from its archives. Returns an `IDisposable` that removes it. |
| `AddHideFilter(owner, Func<string, bool> isHidden)` | Given the canonical path; returning `true` makes the game's lookup fail as if the file didn't exist, even when a loose copy is in the game folder. Returns an `IDisposable`. |
| `AddUnpackPatch(owner, label, byte[] find, byte[] replace, Action? onApplied)` | Overwrites `find` with `replace` (same length) wherever it appears in a chunk the game unpacks. Returns an `IDisposable` that removes it, or `null` when another owner already patches overlapping bytes. `onApplied` runs on the loading thread after each write. |

Observers and filters run on the game's loading thread in registration order. An exception in one is logged and doesn't affect the others or the game's lookup.

## Crash fixed in 1.1.0

Up to 1.0.3 this mod also hooked `NttResourceHandle::IsFileExists`, as the original v1 did, to answer "exists" for mod files the archive index doesn't list. To decide, it read the resource handle's path, and for some handles that read crashes the game outright: near the Federal District puzzle in Coruscant the game crashed whenever any mod with registered files was installed. 1.1.0 removes that hook. New characters, vehicles and their previews still load without it.

For a while the crash was blamed on replaced level population scenes and on the palette, because tests with those were the ones that went to that spot. Unchanged copies of both crashed only because of this hook; they can be registered like any other file.

## Archive positions of replaced files (1.3.1)

The game identifies a file by its archive position: the resource load queue looks resources up by it and hashes it into their keys. Up to 1.3.0 a registered file answered the position lookup with "found" but no position, so the game used whatever value was left over, usually another file's position. A replaced animation then loaded but never played. Since 1.3.1 a registered file that the archives also have answers with the original's own position, so it keeps the identity it has in the unmodded game, while its bytes still come from the mod file. The log notes each file once (`uses the original's archive position`). A registered file the archives don't have answers as before.
