using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace OMP.LSWTSS;

// Diagnostics: the game's own debug log. Release builds keep every call to it (PartySettings, PartyComponent,
// ChangeIdentitySystem, TagController … log what they do) but the logger is an empty stub and a level check skips
// most calls. This hooks the stub, raises the level, and writes the party-related messages to the v1 log, to see
// why a custom character in the party makes the game drop the uncontrolled member.
//
// Steam build only: every address is checked against the bytes it should hold before anything is changed.
public static partial class V1
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate void GameLogDelegate(nint fmt, nint a1, nint a2, nint a3, nint a4, nint a5, nint a6, nint a7);

    static CFuncHook1<GameLogDelegate>? _gameLogHook;
    static int _gameLogCount;

    const int GameLogStubRva = 0x27fc80;     // mov [rsp+10],rdx; mov [rsp+18],r8; mov [rsp+20],r9; ret
    const int GameLogLevelRva = 0x10790f0;   // cmp ecx,[rip+x]; setle al; ret  (x = the log level)

    static readonly byte[] _gameLogStubBytes = [0x48, 0x89, 0x54, 0x24, 0x10, 0x4c, 0x89, 0x44, 0x24, 0x18, 0x4c, 0x89, 0x4c, 0x24, 0x20, 0xc3];

    static readonly Regex _gameLogKeep = new(@"Party|Identity|Tag|Prun|Freeplay|Characters\.prj|Collectable|Spawn|Absent|NewCharacter", RegexOptions.Compiled);

    static void EnableGameLog()
    {
        try
        {
            var module = Process.GetCurrentProcess().MainModule;
            if (module == null) { VehicleLog("[game] no main module"); return; }
            nint b = module.BaseAddress;

            var stub = new byte[_gameLogStubBytes.Length];
            Marshal.Copy(b + GameLogStubRva, stub, 0, stub.Length);
            if (!stub.AsSpan().SequenceEqual(_gameLogStubBytes)) { VehicleLog("[game] log stub not found (not the Steam build?): game log off"); return; }

            var lv = new byte[9];
            Marshal.Copy(b + GameLogLevelRva, lv, 0, lv.Length);
            if (lv[0] != 0x3b || lv[1] != 0x0d || lv[6] != 0x0f || lv[7] != 0x9e) { VehicleLog("[game] log level check not found: game log off"); return; }
            nint levelVar = b + GameLogLevelRva + 6 + BitConverter.ToInt32(lv, 2);
            int old = Marshal.ReadInt32(levelVar);

            _gameLogHook = new CFuncHook1<GameLogDelegate>(b + GameLogStubRva, GameLogDetour);
            _gameLogHook.Enable();
            Marshal.WriteInt32(levelVar, 10);
            VehicleLog($"[game] game log on (level {old} -> 10)");
        }
        catch (Exception e) { VehicleLog($"[game] could not enable the game log: {e.Message}"); }
    }

    static void GameLogDetour(nint fmt, nint a1, nint a2, nint a3, nint a4, nint a5, nint a6, nint a7)
    {
        try
        {
            if (fmt != nint.Zero && _gameLogCount < 20000)
            {
                var f = Marshal.PtrToStringAnsi(fmt);
                if (f != null && _gameLogKeep.IsMatch(f))
                {
                    _gameLogCount++;
                    VehicleLog("[game] " + Format(f, [a1, a2, a3, a4, a5, a6, a7]));
                }
            }
        }
        catch { }
    }

    // printf for the game's messages: %s reads a C string, %d/%u/%x print the register, %f is shown raw
    static string Format(string f, nint[] args)
    {
        var sb = new StringBuilder();
        int ai = 0;
        for (int i = 0; i < f.Length; i++)
        {
            if (f[i] != '%' || i + 1 >= f.Length) { sb.Append(f[i]); continue; }
            int j = i + 1;
            while (j < f.Length && "0123456789.-+ #lhzI".IndexOf(f[j]) >= 0) j++;
            if (j >= f.Length) break;
            char c = f[j];
            if (c == '%') { sb.Append('%'); i = j; continue; }
            nint a = ai < args.Length ? args[ai++] : 0;
            switch (c)
            {
                case 's':
                    string? s = null;
                    if ((long)a > 0x10000 && ((long)a >> 48) == 0) { try { s = Marshal.PtrToStringAnsi(a); } catch { } }
                    sb.Append(s ?? $"<0x{(long)a:x}>");
                    break;
                case 'd': case 'i': sb.Append((int)a); break;
                case 'u': sb.Append((uint)a); break;
                case 'x': case 'X': sb.Append(((uint)a).ToString("x")); break;
                case 'p': sb.Append($"0x{(long)a:x}"); break;
                case 'f': case 'g': sb.Append(BitConverter.Int64BitsToDouble(a).ToString("0.###")); break;
                default: sb.Append($"%{c}"); break;
            }
            i = j;
        }
        return sb.ToString();
    }
}
