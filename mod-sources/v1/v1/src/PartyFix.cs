using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;

namespace OMP.LSWTSS;

// Keeps a custom character in the party after a character change.
//
// A change goes old character -> hologram -> new character. Each step calls PartySettings::ReplaceCreatedEntity
// (0x14108cf60), which removes the old member and adds one for the new character, keyed by the new character's
// party component: first +0x72a, then +0x73a, then its collectable reference. For a custom character
// +0x72a still holds the hologram's key, so the member is added under the hologram's key, the party later finds
// no member for the custom character it spawned, and prunes it (the uncontrolled character disappears).
//
// Before ReplaceCreatedEntity runs, this reads the new character's collectable key (the cache emptied for the read)
// and, when it is one of v1's custom rows and the cache holds something else, puts it in the cache. Game characters
// are left alone. Steam build only: each address is checked against the bytes it should hold.
public static partial class V1
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate void ReplaceCreatedEntityDelegate(nint self, int index, nint oldEntity, nint newEntity, byte flag);

    static CFuncHook1<ReplaceCreatedEntityDelegate>? _replaceCreatedEntityHook;

    // 0x1410821a0 adds a party member from (collectable reference, key); it returns early when the reference's name is
    // empty or the reference is not valid. Logged to see why no member is added for a custom character.
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate nint AddMemberDelegate(nint self, nint reference, nint r8, nint key);
    static CFuncHook1<AddMemberDelegate>? _addMemberHook;

    // 0x1433ec6c0: does this file exist (string object, char* at +0). A party member's reference is its prefab path and
    // is valid only when that file exists; a custom character's prefab is served by v1 from its mod folder, so the
    // game's file system says no and the character is never added to the party. Answer yes for v1's custom resources.
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate byte FileExistsDelegate(nint path);
    static CFuncHook1<FileExistsDelegate>? _fileExistsHook;
    static readonly byte[] _fileExistsBytes = [0x40, 0x53, 0x48, 0x83, 0xec, 0x40, 0x48, 0xc7, 0x44, 0x24, 0x20, 0xfe, 0xff, 0xff, 0xff, 0x48, 0x8b, 0xd9];
    static string[] _customResourcePaths = [];
    static int _customResourceCount = -1;
    static int _fileExistsLogCount;
    static readonly byte[] _addMemberBytes = [0x48, 0x8b, 0xc4, 0x55, 0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57];
    static nint _partyComponentType;   // 0x1410954c0: the party component's type
    static nint _findComponent;        // 0x14133ac70: (entity, type, int* flags) -> component
    static nint _createdKey;           // 0x14109a6d0: (party component) -> key (cache, else collectable reference)
    static HashSet<string>? _customRowKeys;
    static int _partyFixCount;

    static readonly byte[] _replaceCreatedEntityBytes = [0x48, 0x8b, 0xc4, 0x89, 0x50, 0x10, 0x48, 0x89, 0x48, 0x08, 0x55, 0x56, 0x57];
    static readonly byte[] _partyComponentTypeBytes = [0x48, 0x83, 0xec, 0x28, 0xe8];
    static readonly byte[] _findComponentBytes = [0x41, 0x57, 0x48, 0x83, 0xec, 0x50];

    static void EnablePartyFix()
    {
        try
        {
            var module = Process.GetCurrentProcess().MainModule;
            if (module == null) return;
            nint b = module.BaseAddress;
            bool Is(nint at, byte[] want) { var x = new byte[want.Length]; Marshal.Copy(at, x, 0, x.Length); return x.AsSpan().SequenceEqual(want); }
            if (!Is(b + 0x108cf60, _replaceCreatedEntityBytes) || !Is(b + 0x10954c0, _partyComponentTypeBytes)
                || !Is(b + 0x133ac79, _findComponentBytes) || (_createdKeyHook == null && !Is(b + 0x109a6d0, _createdKeyBytes)))
            { VehicleLog("[party-fix] game code not found (not the Steam build?): off"); return; }
            // (0x109a6d0 is already hooked by the party key log when that is on: its bytes are then the hook's jump)
            _partyComponentType = b + 0x10954c0;
            _findComponent = b + 0x133ac70;
            _createdKey = b + 0x109a6d0;
            _replaceCreatedEntityHook = new CFuncHook1<ReplaceCreatedEntityDelegate>(b + 0x108cf60, ReplaceCreatedEntityDetour);
            _replaceCreatedEntityHook.Enable();
            if (Is(b + 0x10821a0, _addMemberBytes))
            {
                _addMemberHook = new CFuncHook1<AddMemberDelegate>(b + 0x10821a0, AddMemberDetour);
                _addMemberHook.Enable();
            }
            else VehicleLog("[party-fix] add-member log: code not found");
            if (Is(b + 0x33ec6c0, _fileExistsBytes))
            {
                _fileExistsHook = new CFuncHook1<FileExistsDelegate>(b + 0x33ec6c0, FileExistsDetour);
                _fileExistsHook.Enable();
            }
            else VehicleLog("[party-fix] file-exists hook: code not found");
            VehicleLog("[party-fix] on");
        }
        catch (Exception e) { VehicleLog($"[party-fix] could not start: {e.Message}"); }
    }

    static HashSet<string> CustomRowKeys()
    {
        if (_customRowKeys != null) return _customRowKeys;
        var keys = new HashSet<string>();
        foreach (var info in _customVehiclesInfo)
        {
            if (info.TableName != "Characters") continue;
            var g = GetCustomCharacterCApi1Guid(info.EntryName);
            var gb = new byte[16];
            unsafe { Marshal.Copy((nint)(&g), gb, 0, 16); }
            keys.Add(Convert.ToHexString(gb));
        }
        return _customRowKeys = keys;
    }

    static unsafe void ReplaceCreatedEntityDetour(nint self, int index, nint oldEntity, nint newEntity, byte flag)
    {
        try { if (newEntity != 0) FixPartyKey(newEntity); }
        catch (Exception e) { if (_partyFixCount++ < 50) VehicleLog($"[party-fix] {e.Message}"); }
        _replaceCreatedEntityHook!.Trampoline!(self, index, oldEntity, newEntity, flag);
    }

    static byte FileExistsDetour(nint path)
    {
        var r = _fileExistsHook!.Trampoline!(path);
        if (r != 0 || path == 0) return r;
        try
        {
            var p = Marshal.ReadIntPtr(path);
            if (p == 0) return r;
            var s = Marshal.PtrToStringAnsi(p);
            if (string.IsNullOrEmpty(s) || !s.EndsWith(".prefab_baked", StringComparison.OrdinalIgnoreCase)) return r;
            // v1's custom resources and the prefabs of its custom characters (served by the asset-replacement mod)
            if (_customResourceCount != _customResourcesInfo.Count + _customVehiclesInfo.Count)
            {
                _customResourcePaths = _customResourcesInfo.Select(x => x.Path)
                    .Concat(_customVehiclesInfo.Select(x => x.PrefabResourcePath ?? ""))
                    .Where(x => x.Length > 0).Select(x => x.Replace('\\', '/').ToLowerInvariant()).Distinct().ToArray();
                _customResourceCount = _customResourcesInfo.Count + _customVehiclesInfo.Count;
            }
            var n = s.Replace('\\', '/').ToLowerInvariant();
            foreach (var c in _customResourcePaths)
                if (n.EndsWith(c, StringComparison.Ordinal) && (n.Length == c.Length || n[n.Length - c.Length - 1] == '/'))
                {
                    if (_fileExistsLogCount++ < 100) VehicleLog($"[party-fix] '{s}' is a custom resource: exists");
                    return 1;
                }
        }
        catch (Exception e) { if (_fileExistsLogCount++ < 100) VehicleLog($"[party-fix] file-exists: {e.Message}"); }
        return r;
    }

    static unsafe nint AddMemberDetour(nint self, nint reference, nint r8, nint key)
    {
        try
        {
            if (_partyFixCount++ < 400 && reference != 0)
            {
                nint vt = Marshal.ReadIntPtr(reference);
                var nameObj = ((delegate* unmanaged[Cdecl]<nint, nint>)Marshal.ReadIntPtr(vt, 0x88))(reference);
                string name = "?"; int len = -1;
                if (nameObj != 0) { len = Marshal.ReadInt16(nameObj, 0xa); var p = Marshal.ReadIntPtr(nameObj); name = ((long)p > 0x10000 && ((long)p >> 47) == 0) ? Marshal.PtrToStringAnsi(p) ?? "" : $"<0x{(long)p:x}>"; }
                var valid = ((delegate* unmanaged[Cdecl]<nint, byte>)Marshal.ReadIntPtr(vt, 0x60))(reference);
                var kb = new byte[16]; if (key != 0) Marshal.Copy(key, kb, 0, 16);
                VehicleLog($"[party-add] ref '{name}' (len {len}) valid {valid} key {Convert.ToHexString(kb).ToLowerInvariant()} busy {Marshal.ReadByte(self, 0x6a4)}");
            }
        }
        catch (Exception e) { VehicleLog($"[party-add] {e.Message}"); }
        return _addMemberHook!.Trampoline!(self, reference, r8, key);
    }

    static unsafe void FixPartyKey(nint entity)
    {
        var type = ((delegate* unmanaged[Cdecl]<nint>)_partyComponentType)();
        int flags = 1;
        var pc = ((delegate* unmanaged[Cdecl]<nint, nint, int*, nint>)_findComponent)(entity, type, &flags);
        if (pc == 0) return;

        var cache = new byte[16];
        Marshal.Copy(pc + 0x73a, cache, 0, 16);
        // read the collectable key with the cache empty, then put the cache back
        Marshal.Copy(new byte[16], 0, pc + 0x73a, 16);
        var k = ((delegate* unmanaged[Cdecl]<nint, nint>)_createdKey)(pc);
        var key = new byte[16];
        if (k != 0) Marshal.Copy(k, key, 0, 16);
        Marshal.Copy(cache, 0, pc + 0x73a, 16);

        var keyHex = Convert.ToHexString(key);
        if (!CustomRowKeys().Contains(keyHex)) return;
        // ReplaceCreatedEntity reads +0x72a first and +0x73a second: both must hold the character's own key
        foreach (var off in new[] { 0x72a, 0x73a })
        {
            var cur = new byte[16];
            Marshal.Copy(pc + off, cur, 0, 16);
            var curHex = Convert.ToHexString(cur);
            if (curHex == keyHex) continue;
            Marshal.Copy(key, 0, pc + off, 16);
            if (_partyFixCount++ < 200)
                VehicleLog($"[party-fix] custom character 0x{(long)entity:x}: +0x{off:x} {curHex.ToLowerInvariant()} -> {keyHex.ToLowerInvariant()}");
        }
    }
}
