using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;

namespace OMP.LSWTSS;

/// <summary>
/// Owns the game's background-character palette, <c>SYSTEMS/POPULATION/CHARACTERPALETTEDATA.PRJ</c>.
/// Mods declare their colour changes with <c>population-palette/set</c>. When it installs, the Mod Manager
/// writes the game's own palette (<c>merged/ORIGINAL.PRJ</c>) and the palette with every enabled mod's
/// changes (<c>merged/CHARACTERPALETTEDATA.PRJ</c>) into this mod's folder.
///
/// The palette is not given to the game as a file: the new colours are written into it as the game unpacks it
/// from its archives (see <see cref="Unpacking"/>), with a slower search of memory as a fallback. It logs what it does
/// to <c>omp-population-palette.log</c>.
/// </summary>
public static class PopulationPalette
{
    public const string GamePath = "SYSTEMS/POPULATION/CHARACTERPALETTEDATA.PRJ";
    public const string MergedSrcPath = "merged/CHARACTERPALETTEDATA.PRJ";
    public const string OriginalSrcPath = "merged/ORIGINAL.PRJ";

    static readonly object Gate = new();
    static readonly List<(string ModId, string Character, string Element)> Declared = new();
    static List<Patch>? _patches;
    static IDisposable? _observer;
    static string _logPath = "omp-population-palette.log";
    static bool _logStarted;
    static int _pass;

    /// <summary>The changes enabled mods declared, by mod.</summary>
    public static IReadOnlyList<(string ModId, string Character, string Element)> DeclaredChanges
    {
        get { lock (Gate) return Declared.ToArray(); }
    }

    static void Log(string message)
    {
        Console.WriteLine($"[population-palette] {message}");
        try
        {
            var line = $"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}";
            lock (Gate)
            {
                if (_logStarted) File.AppendAllText(_logPath, line);
                else File.WriteAllText(_logPath, line); // a new log every game session
                _logStarted = true;
            }
        }
        catch
        {
        }
    }

    sealed class SetPayload
    {
        [JsonProperty("character")]
        public string? Character { get; set; }

        [JsonProperty("element")]
        public string? Element { get; set; }

        [JsonProperty("palette")]
        public int? Palette { get; set; }

        [JsonProperty("apply")]
        public bool? Apply { get; set; }

        [JsonProperty("colour")]
        public string? Colour { get; set; }
    }

    /// <summary>
    /// Handler for <c>population-palette/set</c>. The change itself is in the palette the Mod Manager
    /// wrote; this checks the declaration and records it.
    /// </summary>
    public static class SetAction
    {
        public static void Execute(string modId, string modDirPath, string modActionPayloadAsJson)
        {
            var payload = JsonConvert.DeserializeObject<SetPayload>(modActionPayloadAsJson);
            if (payload == null || string.IsNullOrWhiteSpace(payload.Character) || string.IsNullOrWhiteSpace(payload.Element)
                || (payload.Apply == null && payload.Colour == null))
            {
                Log($"{modId}: a population-palette/set action needs character, element and apply or colour; it was ignored");
                return;
            }
            bool known;
            lock (Gate)
            {
                Declared.Add((modId, payload.Character, payload.Element));
                known = _patches != null;
            }
            if (!known)
            {
                Log($"{modId}: {payload.Character} {payload.Element} isn't in a palette the Mod Manager prepared; install the mod with the ReOMP Mod Manager to apply it");
            }
        }
    }

    /// <summary>Handler for <c>population-palette/serve</c>, run from this mod's own manifest.</summary>
    public static class ServeAction
    {
        public static void Execute(string modId, string modDirPath, string modActionPayloadAsJson)
        {
            // the log goes in the game folder, beside v1's: <game>/mods/population-palette → <game>
            var gameDir = new DirectoryInfo(Path.TrimEndingDirectorySeparator(Path.GetFullPath(modDirPath))).Parent?.Parent?.FullName;
            _logPath = Path.Combine(gameDir ?? ".", "omp-population-palette.log");
            var mergedPath = Path.Combine(modDirPath, MergedSrcPath);
            var originalPath = Path.Combine(modDirPath, OriginalSrcPath);
            if (!File.Exists(mergedPath) || !File.Exists(originalPath))
            {
                Log("no mod changes background-character colours; the game's own palette is used");
                return;
            }
            List<Patch> patches;
            try
            {
                patches = Patch.Between(Palette.Parse(File.ReadAllBytes(originalPath)), Palette.Parse(File.ReadAllBytes(mergedPath)));
            }
            catch (Exception e)
            {
                Log($"couldn't read the prepared palettes: {e.Message}");
                return;
            }
            lock (Gate)
            {
                _patches = patches;
            }
            foreach (var p in patches)
            {
                Log($"to change: {p.Describe()}");
            }
            AssetReplacement.InitIfNotInitialized();
            _observer = AssetReplacement.AddRequestObserver(modId, OnRequest);
            Unpacking.Hook();
            Log($"waiting for the game to load its palette ({patches.Count} palettes to change)");
        }
    }

    static void OnRequest(string requestedPath)
    {
        if (!requestedPath.EndsWith("characterpalettedata.prj", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }
        var pass = Interlocked.Increment(ref _pass);
        var patchedBefore = Unpacking.Patched;
        Log($"the game asked for its palette (load {pass})");
        // The game parses the file after the request returns, and may copy the colours on: write them several times.
        // Every pass runs, even after a find, because a find can be a stale copy rather than the game's palette.
        Task.Run(async () =>
        {
            // Normally the palette is changed as the game unpacks it. Only when that didn't happen, search memory:
            // that search is slow (about a minute) and too late for the far-away characters.
            await Task.Delay(5000);
            if (Unpacking.Patched > patchedBefore)
            {
                return;
            }
            Log($"load {pass}: the palette wasn't changed while unpacking; searching memory");
            var anyMissing = true;
            foreach (var delay in new[] { 0, 1000, 2000, 4000 })
            {
                await Task.Delay(delay);
                await Scanning.WaitAsync();
                try
                {
                    anyMissing = !ApplyAll(pass);
                }
                catch (Exception e)
                {
                    Log($"load {pass}: {e.GetType().Name}: {e.Message}");
                    return;
                }
                finally
                {
                    Scanning.Release();
                }
            }
            Log(anyMissing ? $"load {pass}: done; some palettes were never found in memory" : $"load {pass}: done");
        });
    }

    static readonly SemaphoreSlim Scanning = new(1, 1);

    /// <summary>
    /// The game's archives store files in Oodle-compressed chunks, unpacked by oo2core's OodleLZ_Decompress.
    /// Each unpacked chunk is searched for the changed palettes as stored in the file and written before the game
    /// reads it, so every part of the game sees the new colours from the start. The memory scan stays as a fallback.
    /// </summary>
    static class Unpacking
    {
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        public delegate long DecompressDelegate(nint comp, long compSize, nint raw, long rawLen, int fuzzSafe, int checkCrc, int verbosity,
            nint decBufBase, long decBufSize, nint callback, nint callbackUserData, nint decoderMemory, long decoderMemorySize, int threadPhase);

        [DllImport("kernel32.dll", CharSet = CharSet.Ansi)]
        static extern nint GetModuleHandleA(string name);

        [DllImport("kernel32.dll", CharSet = CharSet.Ansi)]
        static extern nint GetProcAddress(nint module, string name);

        static CFuncHook1<DecompressDelegate>? _hook;
        static int _patched;

        /// <summary>How many palettes were changed while unpacking, this session.</summary>
        public static int Patched => Volatile.Read(ref _patched);

        public static void Hook()
        {
            try
            {
                var module = GetModuleHandleA("oo2core_8_win64.dll");
                var function = module == 0 ? 0 : GetProcAddress(module, "OodleLZ_Decompress");
                if (function == 0)
                {
                    Log("Oodle isn't loaded; only the memory scan is used");
                    return;
                }
                _hook = new CFuncHook1<DecompressDelegate>(function, Detour);
                _hook.Enable();
                Log("watching the game unpack its files for the palette");
            }
            catch (Exception e)
            {
                Log($"couldn't watch the game unpack its files: {e.Message}");
            }
        }

        static long Detour(nint comp, long compSize, nint raw, long rawLen, int fuzzSafe, int checkCrc, int verbosity,
            nint decBufBase, long decBufSize, nint callback, nint callbackUserData, nint decoderMemory, long decoderMemorySize, int threadPhase)
        {
            var result = _hook!.Trampoline!(comp, compSize, raw, rawLen, fuzzSafe, checkCrc, verbosity, decBufBase, decBufSize, callback, callbackUserData, decoderMemory, decoderMemorySize, threadPhase);
            try
            {
                if (result > 0 && raw != 0 && result < int.MaxValue)
                {
                    PatchChunk(raw, (int)result);
                }
            }
            catch
            {
            }
            return result;
        }

        static unsafe void PatchChunk(nint raw, int length)
        {
            var patches = _patches;
            if (patches == null) return;
            var data = new Span<byte>((void*)raw, length);
            foreach (var patch in patches)
            {
                if (patch.RawOriginal.Length == 0 || patch.RawOriginal.Length != patch.RawChanged.Length) continue;
                var from = 0;
                while (from < data.Length)
                {
                    var hit = data.Slice(from).IndexOf(patch.RawOriginal);
                    if (hit < 0) break;
                    patch.RawChanged.CopyTo(data.Slice(from + hit));
                    from += hit + patch.RawChanged.Length;
                    var n = Interlocked.Increment(ref _patched);
                    if (n <= 50) Log($"{patch.Describe()}: changed while the game unpacked its palette");
                }
            }
        }
    }

    /// <summary>Finds every changed palette in memory and writes it. True when each was found at least once.</summary>
    static bool ApplyAll(int pass)
    {
        List<Patch> patches;
        lock (Gate)
        {
            if (_patches == null) return true;
            patches = _patches;
        }
        var found = new int[patches.Count];
        // find everything first, then write: writing while scanning could change what is still to be read
        var hits = new List<(int Index, long Address, int Stride, int ApplyOffset)>();
        foreach (var (start, size) in Memory.WritableRegions())
        {
            Memory.ScanRegion(start, size, patches, (index, address, stride, applyOffset) => hits.Add((index, address, stride, applyOffset)));
        }
        foreach (var (index, address, stride, applyOffset) in hits.Distinct())
        {
            if (patches[index].WriteAt(address, stride, applyOffset))
            {
                found[index]++;
                Log($"load {pass}: {patches[index].Character} palette {patches[index].Index} at 0x{address:X} ({(stride == Memory.RawLayout ? "file layout" : $"parts {stride} bytes apart, switch at +{applyOffset}")})");
            }
        }
        var all = true;
        for (var i = 0; i < patches.Count; i++)
        {
            if (found[i] == 0)
            {
                all = false;
            }
            else
            {
                Log($"load {pass}: {patches[i].Describe()}: changed {found[i]} cop{(found[i] == 1 ? "y" : "ies")} in memory");
            }
        }
        return all;
    }

    /// <summary>One palette of the file: its parts in order.</summary>
    sealed class PaletteEntry
    {
        public string Character = "";
        public int Index;
        public List<Element> Elements = new();
        /// <summary>The palette's bytes in the file, from its first part to its last.</summary>
        public byte[] Raw = Array.Empty<byte>();
    }

    sealed class Element
    {
        public string Name = "";
        public float[] Colour = new float[3];
        public bool Apply;

        public byte[] ColourBytes()
        {
            var b = new byte[12];
            for (var i = 0; i < 3; i++) BitConverter.GetBytes(Colour[i]).CopyTo(b, i * 4);
            return b;
        }
    }

    static class Palette
    {
        /// <summary>The same reading as the Mod Manager's <c>palette.rs</c>.</summary>
        public static List<PaletteEntry> Parse(byte[] d)
        {
            var olst = IndexOf(d, "OLST\0"u8.ToArray(), 0);
            var mobj = olst < 0 ? -1 : IndexOf(d, "MOBJ\0"u8.ToArray(), olst);
            if (mobj < 0) throw new InvalidDataException("not a palette file");
            var p = mobj + 5;
            uint U32() { var v = BitConverter.ToUInt32(d, p); p += 4; return v; }
            int Count() { var n = U32(); if (n > 100_000) throw new InvalidDataException("implausible list length"); return (int)n; }
            string Str() { var n = Count(); var s = System.Text.Encoding.UTF8.GetString(d, p, Math.Max(0, n - 1)); p += n; return s; }
            U32();
            var output = new List<PaletteEntry>();
            var collections = Count();
            for (var c = 0; c < collections; c++)
            {
                var name = Str();
                var atlases = Count();
                for (var a = 0; a < atlases; a++)
                {
                    U32();
                    U32();
                    var has = d[p++];
                    if (has != 0)
                    {
                        p += 16;
                        Str();
                    }
                    U32();
                }
                var palettes = Count();
                for (var i = 0; i < palettes; i++)
                {
                    var entry = new PaletteEntry { Character = name, Index = i };
                    var elements = Count();
                    var rawStart = p;
                    for (var e = 0; e < elements; e++)
                    {
                        var el = new Element { Name = Str() };
                        for (var k = 0; k < 3; k++) { el.Colour[k] = BitConverter.ToSingle(d, p); p += 4; }
                        el.Apply = d[p++] != 0;
                        var layers = Count();
                        p += layers * 2;
                        entry.Elements.Add(el);
                    }
                    entry.Raw = d.AsSpan(rawStart, p - rawStart).ToArray();
                    output.Add(entry);
                }
            }
            if (p != d.Length) throw new InvalidDataException("the palette has data this version doesn't understand");
            return output;
        }

        public static int IndexOf(byte[] d, byte[] pattern, int from)
        {
            var i = d.AsSpan(from).IndexOf(pattern);
            return i >= 0 ? i + from : -1;
        }
    }

    /// <summary>A palette whose colours or switches change, found in memory by its original colours.</summary>
    sealed class Patch
    {
        public string Character = "";
        public int Index;
        public Element[] Original = Array.Empty<Element>();
        public Element[] Changed = Array.Empty<Element>();
        // All parts' colours back to back (12 bytes each), pinned: at a 12-byte stride they can't be taken for a
        // palette in memory (the search starts at 16), and the pinned raw copies below are skipped by address.
        byte[] _originalColours = Array.Empty<byte>();
        byte[] _changedColours = Array.Empty<byte>();
        public ReadOnlySpan<byte> OriginalColour(int e) => _originalColours.AsSpan(e * 12, 12);
        public ReadOnlySpan<byte> ChangedColour(int e) => _changedColours.AsSpan(e * 12, 12);
        public bool Recoloured(int e) => !OriginalColour(e).SequenceEqual(ChangedColour(e));
        public long RawAddress;
        /// <summary>The palette as stored in the file, before and after (the same length): found when the game keeps the file's bytes.</summary>
        public byte[] RawOriginal = Array.Empty<byte>();
        public byte[] RawChanged = Array.Empty<byte>();
        /// <summary>The part searched for first: the one whose colour is rarest in this palette.</summary>
        public int Anchor;

        public static List<Patch> Between(List<PaletteEntry> original, List<PaletteEntry> changed)
        {
            if (original.Count != changed.Count) throw new InvalidDataException("the two palettes don't match");
            var output = new List<Patch>();
            for (var i = 0; i < original.Count; i++)
            {
                var a = original[i];
                var b = changed[i];
                if (a.Elements.Count != b.Elements.Count) throw new InvalidDataException("the two palettes don't match");
                var differs = false;
                for (var e = 0; e < a.Elements.Count; e++)
                {
                    differs |= a.Elements[e].Apply != b.Elements[e].Apply || !a.Elements[e].ColourBytes().AsSpan().SequenceEqual(b.Elements[e].ColourBytes());
                }
                if (!differs || a.Elements.Count < 3) continue;
                var patch = new Patch
                {
                    Character = a.Character,
                    Index = a.Index,
                    Original = a.Elements.ToArray(),
                    Changed = b.Elements.ToArray(),
                    _originalColours = Pinned(a.Elements.SelectMany(x => x.ColourBytes()).ToArray()),
                    _changedColours = Pinned(b.Elements.SelectMany(x => x.ColourBytes()).ToArray()),
                    RawOriginal = Pinned(a.Raw),
                    RawChanged = Pinned(b.Raw),
                };
                patch.RawAddress = (long)Marshal.UnsafeAddrOfPinnedArrayElement(patch.RawOriginal, 0);
                // plain colours (each channel 0 or 1, like white) are everywhere in memory: search by the rarest other one
                int Score(int e)
                {
                    var c = patch.Original[e].Colour;
                    var plain = c.All(v => v == 0f || v == 1f) ? 100 : 0;
                    var same = 0;
                    for (var o = 0; o < patch.Original.Length; o++) if (patch.OriginalColour(o).SequenceEqual(patch.OriginalColour(e))) same++;
                    return plain + same;
                }
                var scores = Enumerable.Range(0, patch.Original.Length).Select(Score).ToArray();
                patch.Anchor = Array.IndexOf(scores, scores.Min());
                output.Add(patch);
            }
            return output;
        }

        static byte[] Pinned(byte[] bytes)
        {
            var pinned = GC.AllocateUninitializedArray<byte>(bytes.Length, pinned: true);
            bytes.CopyTo(pinned, 0);
            return pinned;
        }

        public string Describe()
        {
            var parts = new List<string>();
            for (var e = 0; e < Original.Length; e++)
            {
                if (Original[e].Apply != Changed[e].Apply || Recoloured(e))
                {
                    parts.Add(Changed[e].Name);
                }
            }
            return $"{Character} palette {Index} ({string.Join(", ", parts)})";
        }

        /// <summary>
        /// True when the palette's parts lie at <paramref name="first"/> + e × stride in <paramref name="span"/>
        /// with the original colours (or already the changed ones, from an earlier pass).
        /// </summary>
        public bool Matches(byte[] span, int length, int first, int stride)
        {
            for (var e = 0; e < Original.Length; e++)
            {
                var at = first + e * stride;
                if (at < 0 || at + 12 > length) return false;
                var here = span.AsSpan(at, 12);
                if (!here.SequenceEqual(OriginalColour(e)) && !here.SequenceEqual(ChangedColour(e))) return false;
            }
            return true;
        }

        /// <summary>Where each part's switch is, relative to its colour: the first byte after the colour that holds the original switches.</summary>
        public int FindApplyOffset(byte[] span, int length, int first, int stride)
        {
            for (var o = 12; o < Math.Min(stride, 24); o++)
            {
                var fits = true;
                var mixed = false;
                for (var e = 0; e < Original.Length && fits; e++)
                {
                    var at = first + e * stride + o;
                    if (at >= length) { fits = false; break; }
                    var v = span[at];
                    fits = v == (Original[e].Apply ? 1 : 0) || v == (Changed[e].Apply ? 1 : 0);
                    mixed |= Original[e].Apply != Original[0].Apply;
                }
                if (fits && mixed) return o;
            }
            return -1;
        }

        public bool WriteAt(long first, int stride, int applyOffset)
        {
            if (stride == Memory.RawLayout)
            {
                return Memory.Write(first, RawChanged);
            }
            var ok = true;
            for (var e = 0; e < Original.Length; e++)
            {
                if (Recoloured(e))
                {
                    ok &= Memory.Write(first + (long)e * stride, ChangedColour(e).ToArray());
                }
                if (Original[e].Apply != Changed[e].Apply)
                {
                    if (applyOffset < 0)
                    {
                        Log($"{Describe()}: found, but where {Changed[e].Name}'s on/off switch is couldn't be worked out; only colours were changed");
                        continue;
                    }
                    ok &= Memory.Write(first + (long)e * stride + applyOffset, new[] { (byte)(Changed[e].Apply ? 1 : 0) });
                }
            }
            return ok;
        }
    }

    static class Memory
    {
        const uint MemCommit = 0x1000;
        const uint PageReadWrite = 0x04;
        const uint PageWriteCopy = 0x08;
        const uint PageExecuteReadWrite = 0x40;
        const uint PageGuard = 0x100;
        const uint PageNoAccess = 0x01;
        const int Chunk = 32 * 1024 * 1024;
        const int Overlap = 8192;
        /// <summary>Passed as the stride for a copy of the file's own bytes.</summary>
        public const int RawLayout = -1;
        static readonly byte[] ChunkBuffer = new byte[Chunk + Overlap];

        [StructLayout(LayoutKind.Sequential)]
        struct MemoryBasicInformation
        {
            public IntPtr BaseAddress;
            public IntPtr AllocationBase;
            public uint AllocationProtect;
            public ushort PartitionId;
            public IntPtr RegionSize;
            public uint State;
            public uint Protect;
            public uint Type;
        }

        [DllImport("kernel32.dll")]
        static extern IntPtr VirtualQuery(IntPtr address, out MemoryBasicInformation buffer, IntPtr length);

        [DllImport("kernel32.dll")]
        static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool WriteProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr written);

        public static IEnumerable<(long Start, long Size)> WritableRegions()
        {
            long address = 0x10000;
            var size = (IntPtr)Marshal.SizeOf<MemoryBasicInformation>();
            while (address < 0x7FFF_FFFF_0000)
            {
                if (VirtualQuery((IntPtr)address, out var info, size) == IntPtr.Zero) yield break;
                var start = (long)info.BaseAddress;
                var length = (long)info.RegionSize;
                if (length <= 0) yield break;
                var writable = (info.Protect & (PageReadWrite | PageWriteCopy | PageExecuteReadWrite)) != 0;
                if (info.State == MemCommit && writable && (info.Protect & (PageGuard | PageNoAccess)) == 0)
                {
                    yield return (start, length);
                }
                address = start + length;
            }
        }

        public static byte[]? Read(long address, int length)
        {
            var buffer = new byte[length];
            if (!ReadProcessMemory(GetCurrentProcess(), (IntPtr)address, buffer, (IntPtr)length, out var read) || (long)read != length)
            {
                return null;
            }
            return buffer;
        }

        public static bool Write(long address, byte[] bytes)
        {
            return WriteProcessMemory(GetCurrentProcess(), (IntPtr)address, bytes, (IntPtr)bytes.Length, out var written) && (long)written == bytes.Length;
        }

        /// <summary>Reports each place in the region where one of the palettes lies, with its stride and switch offset.</summary>
        public static void ScanRegion(long start, long size, List<Patch> patches, Action<int, long, int, int> onFound)
        {
            for (long offset = 0; offset < size; offset += Chunk)
            {
                // chunks overlap by Overlap bytes so a palette across a boundary is still seen whole
                var length = (int)Math.Min(Chunk + Overlap, size - offset);
                // one buffer for every chunk (scans don't overlap: see Scanning)
                var buffer = ChunkBuffer;
                if (!ReadProcessMemory(GetCurrentProcess(), (IntPtr)(start + offset), buffer, (IntPtr)length, out var read) || (long)read != length) continue;
                for (var i = 0; i < patches.Count; i++)
                {
                    var patch = patches[i];
                    if (patch.RawOriginal.Length > 0 && patch.RawOriginal.Length == patch.RawChanged.Length)
                    {
                        var from = 0;
                        while (from < length)
                        {
                            var hit = buffer.AsSpan(from, length - from).IndexOf(patch.RawOriginal);
                            if (hit < 0) break;
                            var at = from + hit;
                            from = at + patch.RawOriginal.Length;
                            if (offset > 0 && at < Overlap) continue;
                            if (start + offset + at == patch.RawAddress) continue; // this mod's own copy
                            onFound(i, start + offset + at, RawLayout, -1);
                        }
                    }
                    var anchors = new List<byte[]> { patch.OriginalColour(patch.Anchor).ToArray() };
                    if (patch.Recoloured(patch.Anchor)) anchors.Add(patch.ChangedColour(patch.Anchor).ToArray());
                    foreach (var anchor in anchors)
                    {
                        var from = 0;
                        var hits = 0;
                        while (from < length && hits < 100_000)
                        {
                            var hit = buffer.AsSpan(from, length - from).IndexOf(anchor);
                            if (hit < 0) break;
                            hits++;
                            var at = from + hit;
                            from = at + 4;
                            if (offset > 0 && at < Overlap) continue; // seen at the end of the previous chunk
                            for (var stride = 16; stride <= 256; stride += 4)
                            {
                                var first = at - patch.Anchor * stride;
                                if (patch.Matches(buffer, length, first, stride))
                                {
                                    onFound(i, start + offset + first, stride, patch.FindApplyOffset(buffer, length, first, stride));
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
