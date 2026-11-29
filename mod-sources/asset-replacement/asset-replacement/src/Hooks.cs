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

    // Vtable slot 31 looks a path up in the archives and writes where its data is (archive index and
    // offset) to arg1. The game reads some files straight from that place instead of opening them:
    // level population scenes and the SYSTEMS/POPULATION data, at least. A mod's replacement for an
    // archive file must answer "not in the archives", or the game reads from a position this hook
    // never wrote and crashes. A new file (not in the archives) keeps the old answer.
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
                        var inArchive = _getPositionHook!.Trampoline!(nativeDataRawPtr, arg0, arg1) != 0;
                        if (inArchive)
                        {
                            LogOnce(canon, $"{canon}: replaces an archive file; reported as not in the archives so the game opens the mod's file");
                            return 0;
                        }
                        return 1;
                    }
                }
            }
            return _getPositionHook!.Trampoline!(nativeDataRawPtr, arg0, arg1);
        }
    );

    static readonly System.Collections.Generic.HashSet<string> _logged = new();

    static void LogOnce(string key, string message)
    {
        lock (_logged)
        {
            if (!_logged.Add(key)) return;
        }
        Log(message);
    }

    // The game checks its archive index before loading some resources (e.g. vehicle
    // previews). Files added by mods aren't in that index, so report them as existing.
    static readonly CFuncHook1<NttResourceHandle.IsFileExistsMethod.NativeDelegate> _isFileExistsHook = new(
        NttResourceHandle.IsFileExistsMethod.Info.NativePtr,
        (nativeDataRawPtr) =>
        {
            var result = _isFileExistsHook!.Trampoline!(nativeDataRawPtr);
            if (result || nativeDataRawPtr == nint.Zero || !HasRegistrations)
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
