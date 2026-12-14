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
            EnablePartyKeyLog(b);
        }
        catch (Exception e) { VehicleLog($"[game] could not enable the game log: {e.Message}"); }
    }

    // The party pairs the characters it spawned with its member list by a 16-byte key, the GUID of each one's
    // collectable reference (0x14109a6d0 for a spawned character's party component, 0x1410860f0 for a member
    // entry). Logged when a key changes, to see which key a custom character has.
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate nint CreatedKeyDelegate(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate nint DesiredKeyDelegate(nint self, byte resolve);
    static CFuncHook1<CreatedKeyDelegate>? _createdKeyHook;
    static CFuncHook1<DesiredKeyDelegate>? _desiredKeyHook;
    static readonly System.Collections.Generic.Dictionary<nint, string> _lastKey = new();
    static int _keyLogCount;
    static readonly byte[] _createdKeyBytes = [0x40, 0x53, 0x48, 0x83, 0xec, 0x20, 0x48, 0x8b, 0xd9, 0x33, 0xc0];
    static readonly byte[] _desiredKeyBytes = [0x48, 0x89, 0x5c, 0x24, 0x18, 0x56, 0x48, 0x83, 0xec, 0x20, 0x48, 0x8b, 0xf1];

    static void EnablePartyKeyLog(nint b)
    {
        bool Is(int rva, byte[] want) { var x = new byte[want.Length]; Marshal.Copy(b + rva, x, 0, x.Length); return x.AsSpan().SequenceEqual(want); }
        if (Is(0x109a6d0, _createdKeyBytes))
        {
            _createdKeyHook = new CFuncHook1<CreatedKeyDelegate>(b + 0x109a6d0, self => { var r = _createdKeyHook!.Trampoline!(self); LogKey("spawned", self, r); return r; });
            _createdKeyHook.Enable();
        }
        else VehicleLog("[game] party key (spawned) not found");
        if (Is(0x10860f0, _desiredKeyBytes))
        {
            _desiredKeyHook = new CFuncHook1<DesiredKeyDelegate>(b + 0x10860f0, (self, resolve) => { var r = _desiredKeyHook!.Trampoline!(self, resolve); LogKey("member", self, r); return r; });
            _desiredKeyHook.Enable();
        }
        else VehicleLog("[game] party key (member) not found");
    }

    static void LogKey(string what, nint self, nint key)
    {
        try
        {
            if (_keyLogCount > 6000) return;
            var hex = "null";
            if (key != nint.Zero) { var k = new byte[16]; Marshal.Copy(key, k, 0, 16); hex = Convert.ToHexString(k).ToLowerInvariant(); }
            lock (_lastKey)
            {
                if (_lastKey.TryGetValue(self, out var old) && old == hex) return;
                _lastKey[self] = hex;
            }
            _keyLogCount++;
            // a member entry's entity (+0x48, low bit is a flag) and the entry's own key (+0x108)
            var extra = "";
            if (what == "member")
            {
                var ent = Marshal.ReadInt64(self, 0x48) & ~1L;
                var own = new byte[16]; Marshal.Copy(self + 0x108, own, 0, 16);
                extra = $" (entity 0x{ent:x}, own {Convert.ToHexString(own).ToLowerInvariant()})";
            }
            VehicleLog($"[party-key] {what} 0x{(long)self:x}: {hex}{extra}");
        }
        catch { }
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
                    // a character change: log every party key read again from here (a read that returns the old key shows too)
                    if (f.Contains("ReplaceCreatedEntity") || f.Contains("RequestChangeIdentityTo")) lock (_lastKey) _lastKey.Clear();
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
