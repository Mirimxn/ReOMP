using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Newtonsoft.Json;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public static partial class AssetReplacement
{
    /// <summary>
    /// Handler for the <c>asset-replacement/keep-loaded</c> manifest action: loads a scene graph resource (a prefab)
    /// once the game runs and holds it for the rest of the session. For files the game would otherwise only load
    /// from an area's load list (`*.scene_baked.res`), which mods can't lengthen: a far-away head copy for one
    /// background character, while the head it replaces stays in the list for the others.
    /// </summary>
    public static class KeepLoadedAction
    {
        sealed class Payload
        {
            [JsonProperty("path")]
            public required string Path { get; set; }
        }

        public static void Execute(string modId, string modDirPath, string modActionPayloadAsJson)
        {
            InitIfNotInitialized();
            var payload = JsonConvert.DeserializeObject<Payload>(modActionPayloadAsJson)
                ?? throw new InvalidOperationException("asset-replacement/keep-loaded needs a payload with path");
            KeepLoaded(modId, payload.Path);
        }
    }

    sealed class KeptResource
    {
        public required string Owner;
        public required string Path;
        public NttSceneGraphResourceHandle.NativeHandle Handle;
        public bool Started;
        public string LastState = "";
    }

    static readonly List<KeptResource> _kept = new();
    static CFuncHook1<GameFramework.ProcessMethod.NativeDelegate>? _keepLoadedHook;
    static int _keepLoadedFrames;

    /// <summary>
    /// Loads <paramref name="path"/> (a scene graph resource such as a <c>.prefab_baked</c>) after the game has
    /// started and keeps it loaded. Several owners may keep the same path; each gets its own handle.
    /// </summary>
    public static void KeepLoaded(string owner, string path)
    {
        var canon = path.Replace('\\', '/').ToLowerInvariant();
        lock (_kept)
        {
            if (_kept.Exists(k => k.Owner == owner && k.Path == canon)) return;
            _kept.Add(new KeptResource { Owner = owner, Path = canon });
            if (_keepLoadedHook == null)
            {
                _keepLoadedHook = new(
                    GameFramework.ProcessMethod.Info.NativePtr,
                    (nativeDataPtr) =>
                    {
                        try
                        {
                            KeepLoadedTick();
                        }
                        catch (Exception e)
                        {
                            Log($"keep-loaded: {e.Message}");
                        }
                        return _keepLoadedHook!.Trampoline!(nativeDataPtr);
                    }
                );
                _keepLoadedHook.Enable();
            }
        }
        Log($"{owner}: will keep {canon} loaded");
    }

    // On the game's thread, once per frame. Loads start a few seconds in, when the game's resource system runs;
    // each handle's state is logged when it changes (fileExists / loaded / fixedUp).
    static void KeepLoadedTick()
    {
        _keepLoadedFrames++;
        if (_keepLoadedFrames < 300 || _keepLoadedFrames % 30 != 0) return;
        lock (_kept)
        {
            foreach (var k in _kept)
            {
                if (!k.Started)
                {
                    k.Started = true;
                    var size = Marshal.SizeOf<NttSceneGraphResourceHandle.NativeData>();
                    k.Handle = (NttSceneGraphResourceHandle.NativeHandle)Marshal.AllocHGlobal(size);
                    for (var i = 0; i < size; i++) Marshal.WriteByte(k.Handle, i, 0);
                    k.Handle.Constructor(2);
                    k.Handle.ResourcePath1 = k.Path;
                    k.Handle.AsyncLoad();
                    Log($"{k.Owner}: loading {k.Path}");
                }
                string state;
                try
                {
                    var r = k.Handle.AsNttResourceHandle();
                    state = $"loaded={r.IsLoaded()} fixedUp={r.IsLoadedAndFixedUp()}";
                }
                catch (Exception e)
                {
                    state = $"state unknown ({e.Message})";
                }
                if (state != k.LastState)
                {
                    k.LastState = state;
                    Log($"{k.Owner}: {k.Path} {state}");
                }
            }
        }
    }
}
