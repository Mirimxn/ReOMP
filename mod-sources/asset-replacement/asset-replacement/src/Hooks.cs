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

    const bool DisableExistsAnswer = true;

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

    // Vtable slot 31 looks a path up in the archives and writes where its data is (archive index and
    // offset) to arg1. Registered files answer "found" without a position, as OMP always did: answering
    // "not found" for replaced archive files (1.0.2) made the game crash with ordinary character mods.
    // Files the game reads straight from that position (level population scenes, SYSTEMS/POPULATION
    // data) therefore can't be replaced through this mod yet; see mod.md.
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
                        return 1;
                    }
                }
            }
            return _getPositionHook!.Trampoline!(nativeDataRawPtr, arg0, arg1);
        }
    );

    // The game checks its archive index before loading some resources (e.g. vehicle
    // previews). Files added by mods aren't in that index, so report them as existing.
    static readonly CFuncHook1<NttResourceHandle.IsFileExistsMethod.NativeDelegate> _isFileExistsHook = new(
        NttResourceHandle.IsFileExistsMethod.Info.NativePtr,
        (nativeDataRawPtr) =>
        {
            var result = _isFileExistsHook!.Trampoline!(nativeDataRawPtr);
            // TEST 1.0.4: the path of a handle the archives don't have is no longer read here, to see whether
            // reading it is what crashes the game near Coruscant's Federal District puzzle (any mod installed).
            // New files the archive index doesn't list (vehicle previews) may not load in this test build.
            if (DisableExistsAnswer || result || nativeDataRawPtr == nint.Zero || !HasRegistrations)
            {
                return result;
            }
            try
            {
                var path = ((NttResourceHandle.NativeHandle)nativeDataRawPtr).ResourcePath1;
                if (!string.IsNullOrEmpty(path) && IsRegistered(path))
                {
                    return true;
                }
            }
            catch (Exception)
            {
            }
            return result;
        }
    );
}
