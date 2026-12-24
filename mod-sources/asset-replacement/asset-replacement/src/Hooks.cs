using System;
using System.Runtime.InteropServices;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

// The game's file hooks, moved here from v1 so one mod owns them.
public static partial class AssetReplacement
{
    static CApi1.NuFileDeviceDat.NativeHandle _datDevice;
    static CApi1.NttFile.FileDevicePC.NativeHandle _hostDevice;

    static readonly CFuncHook1<CApi1.NuFileDeviceDat.ConstructorMethod.NativeDelegate> _datDeviceConstructorHook = new(
        CApi1.NuFileDeviceDat.ConstructorMethod.Info.NativePtr,
        (nativeDataRawPtr) =>
        {
            _datDevice = (CApi1.NuFileDeviceDat.NativeHandle)nativeDataRawPtr;
            Log("acquired the archive file device");
            return _datDeviceConstructorHook!.Trampoline!(nativeDataRawPtr);
        }
    );

    static readonly CFuncHook1<NttFile.FileDevicePC.ConstructorMethod.NativeDelegate> _hostDeviceConstructorHook = new(
        NttFile.FileDevicePC.ConstructorMethod.Info.NativePtr,
        (nativeDataRawPtr, arg0, arg1) =>
        {
            if (Marshal.PtrToStringUTF8(arg0) == "host:")
            {
                _hostDevice = (NttFile.FileDevicePC.NativeHandle)nativeDataRawPtr;
                Log("acquired the game folder file device");
            }
            return _hostDeviceConstructorHook!.Trampoline!(nativeDataRawPtr, arg0, arg1);
        }
    );

    // A path in the game folder that never exists, for opening hidden files.
    static readonly nint _missingPath = Marshal.StringToCoTaskMemUTF8("omp-hidden/this-file-is-hidden");

    // A routed path is opened from the game folder. A hidden path is opened there under a
    // name that doesn't exist, so the open fails as if the file didn't exist, even when a
    // loose copy of the hidden file is in the game folder.
    static readonly CFuncHook1<CApi1.NuFileDeviceDat.CreateFileMethod.NativeDelegate> _createFileHook = new(
        CApi1.NuFileDeviceDat.CreateFileMethod.Info.NativePtr,
        (nativeDataRawPtr, arg0, arg1, arg2) =>
        {
            if (nativeDataRawPtr == _datDevice)
            {
                var path = Marshal.PtrToStringUTF8(Marshal.ReadIntPtr(arg1));
                if (path != null)
                {
                    NotifyRequest(path);
                    var canon = CanonPath(path);
                    if (IsHidden(canon))
                    {
                        var requested = Marshal.ReadIntPtr(arg1);
                        Marshal.WriteIntPtr(arg1, _missingPath);
                        try
                        {
                            return _hostDevice.CreateFile(arg0, arg1, arg2);
                        }
                        finally
                        {
                            Marshal.WriteIntPtr(arg1, requested);
                        }
                    }
                    if (IsRegistered(canon))
                    {
                        return _hostDevice.CreateFile(arg0, arg1, arg2);
                    }
                }
            }
            return _createFileHook!.Trampoline!(nativeDataRawPtr, arg0, arg1, arg2);
        }
    );

    // Vtable slot 31 looks a path up in the archives and writes where its data is (archive index << 56 |
    // offset) to arg1. Answering "not found" for replaced archive files (1.0.2) made the game crash with
    // ordinary character mods, so registered files answer "found".
    //
    // Up to 1.3.0 they answered "found" without writing a position. The caller (0x33eb8c0 in the Steam build)
    // then returns whatever its stack slot held, usually another file's position. The game uses that position
    // as the file's identity: the resource load queue looks resources up by it and hashes it into their keys,
    // and read requests are sorted by it. Replaced animations loaded but never played (2026-12-24 tests),
    // most likely because of that mix-up. Since 1.3.1 a replaced archive file answers with the original's own
    // position, so it keeps the identity it has without mods; only the bytes come from the mod file (create-file
    // hook). A registered file the archives don't have still answers "found" without a position.
    // Files the game reads straight from that position (level population scenes, SYSTEMS/POPULATION
    // data) still can't be replaced through this mod; see mod.md.
    static readonly CFuncHook1<CApi1.NuFileDeviceDat.FileGetPositionMethod.NativeDelegate> _getPositionHook = new(
        CApi1.NuFileDeviceDat.FileGetPositionMethod.Info.NativePtr,
        (nativeDataRawPtr, arg0, arg1) =>
        {
            if (nativeDataRawPtr == _datDevice)
            {
                var path = Marshal.PtrToStringUTF8(Marshal.ReadIntPtr(arg0));
                if (path != null)
                {
                    NotifyRequest(path);
                    var canon = CanonPath(path);
                    if (IsHidden(canon))
                    {
                        return 0;
                    }
                    if (IsRegistered(canon))
                    {
                        var found = _getPositionHook!.Trampoline!(nativeDataRawPtr, arg0, arg1);
                        if (found != 0)
                        {
                            LogPositionOnce(canon, Marshal.ReadInt64(arg1));
                        }
                        return 1;
                    }
                }
            }
            return _getPositionHook!.Trampoline!(nativeDataRawPtr, arg0, arg1);
        }
    );

    static readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte> _positionLogged = new();

    static void LogPositionOnce(string canon, long position)
    {
        if (_positionLogged.TryAdd(canon, 0))
        {
            Log($"{canon}: uses the original's archive position 0x{position:X16}");
        }
    }

    // There used to be a hook on NttResourceHandle.IsFileExists here, from the original v1, answering "exists"
    // for mod files the archive index doesn't list. It read the handle's ResourcePath1, which crashes the game
    // for some handles (near the Federal District puzzle in Coruscant, with any mod installed). Without it, new
    // characters, vehicles and their previews still load (developer test, 0.14.10), so it was removed in 1.1.0.
}
