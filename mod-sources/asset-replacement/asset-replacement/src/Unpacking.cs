using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;
using Newtonsoft.Json;

namespace OMP.LSWTSS;

// Some game files never reach the file hooks: the game reads them straight from its archives at the position
// the archive index gives (level population lists, SYSTEMS/POPULATION data such as AgentTypesData.prj and
// CharacterPaletteData.prj). The archives store files in Oodle-compressed chunks unpacked by oo2core's
// OodleLZ_Decompress, so those files are changed as they are unpacked: each unpacked chunk is searched for the
// bytes a patch replaces. A patch keeps the file's length, so the game's offsets stay valid.
public static partial class AssetReplacement
{
    sealed class UnpackPatch
    {
        public required string Owner;
        public required string Label;
        public required byte[] Find;
        public required byte[] Replace;
        /// <summary>The file name the patch is for, lower case (for the "file unpacked" log line), or null.</summary>
        public string? FileName;
        public int Seen;
        public Action? OnApplied;
        public int Applied;
    }

    static UnpackPatch[] _unpackPatches = [];

    /// <summary>
    /// Replaces <paramref name="find"/> with <paramref name="replace"/> (same length) wherever it appears in a
    /// file chunk the game unpacks from its archives. Returns a token that removes the patch, or null when another
    /// owner already patches the same bytes (logged with both owners). <paramref name="onApplied"/> runs, on the
    /// game's loading thread, each time the patch is written.
    /// </summary>
    public static IDisposable? AddUnpackPatch(string owner, string label, byte[] find, byte[] replace, Action? onApplied = null) =>
        AddUnpackPatch(owner, label, find, replace, null, onApplied);

    /// <summary>
    /// As above; <paramref name="gamePath"/> names the file the bytes are in. When a chunk that starts that file
    /// is unpacked, the log says so and whether the bytes were found, which tells a missing match from a file
    /// the game doesn't unpack through Oodle.
    /// </summary>
    public static IDisposable? AddUnpackPatch(string owner, string label, byte[] find, byte[] replace, string? gamePath, Action? onApplied)
    {
        if (find.Length == 0 || find.Length != replace.Length)
        {
            Log($"{owner}: patch \"{label}\" skipped: the bytes to find and their replacement must be the same, non-zero length");
            return null;
        }
        var fileName = string.IsNullOrEmpty(gamePath) ? null : System.IO.Path.GetFileName(CanonPath(gamePath)).ToLowerInvariant();
        var patch = new UnpackPatch { Owner = owner, Label = label, Find = find, Replace = replace, FileName = fileName, OnApplied = onApplied };
        lock (_lock)
        {
            foreach (var other in _unpackPatches)
            {
                if (other.Owner != owner && Overlaps(other.Find, find))
                {
                    Log($"{owner}: patch \"{label}\" changes the same bytes as \"{other.Label}\" from {other.Owner}, so it isn't used");
                    return null;
                }
            }
            _unpackPatches = [.. _unpackPatches, patch];
        }
        Unpacking.Hook();
        Log($"{owner}: patch \"{label}\" ({find.Length} bytes) applies as the game unpacks its files");
        return new Subscription(() =>
        {
            lock (_lock)
            {
                var list = new List<UnpackPatch>(_unpackPatches);
                list.Remove(patch);
                _unpackPatches = [.. list];
            }
        });
    }

    // Two patches clash when one's bytes contain the other's.
    static bool Overlaps(byte[] a, byte[] b) =>
        a.AsSpan().IndexOf(b) >= 0 || b.AsSpan().IndexOf(a) >= 0;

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
        static int _chunks;
        static int _tried;

        public static void Hook()
        {
            if (Interlocked.Exchange(ref _tried, 1) == 1) return;
            try
            {
                var module = GetModuleHandleA("oo2core_8_win64.dll");
                var function = module == 0 ? 0 : GetProcAddress(module, "OodleLZ_Decompress");
                if (function == 0)
                {
                    Log("Oodle isn't loaded, so patches made while unpacking aren't used");
                    return;
                }
                _hook = new CFuncHook1<DecompressDelegate>(function, Detour);
                _hook.Enable();
                Log("watching the game unpack its files");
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
            var patches = _unpackPatches;
            if (patches.Length == 0) return;
            if (Interlocked.Increment(ref _chunks) == 1) Log("the game unpacked its first file chunk; patches are being checked");
            var data = new Span<byte>((void*)raw, length);
            foreach (var patch in patches)
            {
                var startsFile = patch.FileName != null && HeaderNames(data, patch.FileName);
                var before = patch.Applied;
                var from = 0;
                while (from < data.Length)
                {
                    var hit = data.Slice(from).IndexOf(patch.Find);
                    if (hit < 0) break;
                    patch.Replace.CopyTo(data.Slice(from + hit));
                    from += hit + patch.Replace.Length;
                    var n = Interlocked.Increment(ref patch.Applied);
                    if (n <= 20) Log($"{patch.Owner}: patch \"{patch.Label}\" written while the game unpacked a file");
                    try
                    {
                        patch.OnApplied?.Invoke();
                    }
                    catch (Exception e)
                    {
                        Log($"{patch.Owner}: after patch \"{patch.Label}\": {e.Message}");
                    }
                }
                if (startsFile && Interlocked.Increment(ref patch.Seen) <= 10)
                {
                    Log(patch.Applied > before
                        ? $"{patch.Owner}: unpacked {patch.FileName}, patch \"{patch.Label}\" written"
                        : $"{patch.Owner}: unpacked {patch.FileName} ({length} bytes in this chunk), but the bytes of patch \"{patch.Label}\" weren't in it");
                }
            }
        }
    }

    // A game file starts with its header: a size, "CC4HSERHSER", then its own path. True when the start of the
    // chunk names the file (case-insensitive).
    static bool HeaderNames(ReadOnlySpan<byte> chunk, string fileName)
    {
        var head = chunk.Slice(0, Math.Min(chunk.Length, 160));
        if (head.IndexOf("HSERHSER"u8) < 0) return false;
        Span<char> text = stackalloc char[head.Length];
        for (var i = 0; i < head.Length; i++) text[i] = char.ToLowerInvariant((char)head[i]);
        return ((ReadOnlySpan<char>)text).IndexOf(("/" + fileName).AsSpan()) >= 0;
    }

    /// <summary>Handler for the <c>asset-replacement/patch</c> manifest action.</summary>
    public static class PatchAction
    {
        sealed class Payload
        {
            /// <summary>The game file the bytes are in, for logs and the manager's conflict check.</summary>
            [JsonProperty("path")]
            public required string Path { get; set; }

            [JsonProperty("find")]
            public required string Find { get; set; }

            [JsonProperty("replace")]
            public required string Replace { get; set; }
        }

        public static void Execute(string modId, string modDirPath, string modActionPayloadAsJson)
        {
            InitIfNotInitialized();
            var payload = JsonConvert.DeserializeObject<Payload>(modActionPayloadAsJson)
                ?? throw new InvalidOperationException("asset-replacement/patch needs a payload with path, find and replace");
            byte[] find, replace;
            try
            {
                find = FromHex(payload.Find);
                replace = FromHex(payload.Replace);
            }
            catch (FormatException e)
            {
                Log($"{modId}: patch for {payload.Path} skipped: {e.Message}");
                return;
            }
            AddUnpackPatch(modId, $"{CanonPath(payload.Path)} ({modId})", find, replace, payload.Path, null);
        }

        static byte[] FromHex(string hex)
        {
            var clean = hex.Replace(" ", "");
            if (clean.Length % 2 != 0) throw new FormatException("a hex string has an odd number of digits");
            var bytes = new byte[clean.Length / 2];
            for (var i = 0; i < bytes.Length; i++)
            {
                bytes[i] = byte.Parse(clean.AsSpan(i * 2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            }
            return bytes;
        }
    }
}
