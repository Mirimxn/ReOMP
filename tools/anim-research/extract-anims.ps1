# Read-only: lists every file in the game's GAME*.DAT archives and copies out a few animation-related
# files (still packed) into .\anim-research next to this script. Nothing in the game folder is changed.
param([string]$Pattern = '^chars/minifig/clonetrooper/|^chars/super_character/super_minifig/|^chars/super_character/super_face/animation/|^chars/droids/r2d2/', [string]$Out = 'anim-research')
$ErrorActionPreference = 'Stop'
$game = 'C:\Program Files (x86)\Steam\steamapps\common\LEGO Star Wars - The Skywalker Saga'
$out = Join-Path $PSScriptRoot $Out
$pattern = $Pattern
$cap = 350MB
Add-Type -Language CSharp -TypeDefinition @'
using System; using System.IO; using System.Text; using System.Collections.Generic; using System.Text.RegularExpressions;
public static class DatX {
  static uint BE32(byte[] b, int o) { return (uint)((b[o] << 24) | (b[o+1] << 16) | (b[o+2] << 8) | b[o+3]); }
  static int BE16(byte[] b, int o) { return (b[o] << 8) | b[o+1]; }
  static ulong Fnv64(string s) { ulong h = 0xcbf29ce484222325UL; foreach (char ch in s) { int c = ch; if (c >= 97 && c <= 122) c -= 32; h ^= (ulong)(c & 0xff); h *= 0x100000001b3UL; } return h; }
  static byte[] ReadAt(FileStream fs, long off, int n) { var b = new byte[n]; fs.Position = off; int r = 0; while (r < n) { int k = fs.Read(b, r, n - r); if (k <= 0) break; r += k; } return b; }
  public static long Total = 0;
  public static string Run(string dat, string outDir, string pattern, long cap, StreamWriter list, StreamWriter manifest) {
    var rx = new Regex(pattern); string name = Path.GetFileName(dat); int copied = 0;
    using (var fs = File.OpenRead(dat)) {
      var h0 = ReadAt(fs, 0, 8); uint o32 = BitConverter.ToUInt32(h0, 0); long off;
      if ((o32 & 0x80000000) != 0) off = (long)(o32 ^ 0xffffffff) * 256 + 256; else off = o32;
      if (fs.Length > 4294967295L && off < 4294967296L) off += 4294967296L;
      int sz = (int)BitConverter.ToUInt32(h0, 4); var h = ReadAt(fs, off, sz);
      Directory.CreateDirectory(Path.Combine(outDir, "index")); File.WriteAllBytes(Path.Combine(outDir, "index", name + "." + off + ".idx"), h);
      if (Encoding.ASCII.GetString(h, 4, 4) != ".CC4") return name + ": not a supported archive";
      int archiveId = (int)BE32(h, 12); int namesCount = (int)BE32(h, 24); int namesSize = (int)BE32(h, 28);
      int p = 32 + 4 + namesSize; var folders = new string[namesCount]; var paths = new List<string>();
      for (int i = 0; i < namesCount; i++) {
        uint nameOffset = BE32(h, p); int folderId = BE16(h, p + 4); int fileId = BE16(h, p + 10); p += 12;
        if (nameOffset == 0xffffffff) continue; int o = 32 + (int)nameOffset, e = o; while (h[e] != 0) e++;
        string nm = Encoding.GetEncoding(28591).GetString(h, o, e - o); if (i == namesCount - 1) fileId = paths.Count;
        nm = (folders[folderId] ?? "") + "\\" + nm; if (fileId != 0) paths.Add(nm); else folders[i] = nm; }
      p += 4; int fc = (int)BE32(h, p); p += 4;
      var offs = new long[fc]; var zs = new uint[fc]; var ss = new uint[fc]; var pk = new uint[fc];
      for (int i = 0; i < fc; i++) { uint hi = BE32(h, p), lo = BE32(h, p + 4), z = BE32(h, p + 8), s = BE32(h, p + 12); uint packed = 0; long offset;
        if (archiveId <= -13) { packed = hi >> 24; offset = (long)(hi & 0xffffff) * 4294967296L + lo; }
        else { offset = (long)hi * 4294967296L + lo; if (archiveId <= -10) { packed = s >> 31; s &= 0x7fffffff; } }
        offs[i] = offset; zs[i] = z; ss[i] = s; pk[i] = packed; p += 16; }
      var map = new Dictionary<ulong, int>();
      for (int i = 0; i < fc; i++) { int q = p + 8 * i; if (q + 8 <= h.Length) map[((ulong)BE32(h, q) << 32) | BE32(h, q + 4)] = i; }
      int named = 0;
      foreach (var n in paths) { string s = n.Substring(1); int k; if (!map.TryGetValue(Fnv64(s), out k)) continue; named++;
        string path = s.Replace('\\', '/').ToLowerInvariant();
        list.WriteLine(name + "\t" + path + "\t" + ss[k] + "\t" + zs[k] + "\t" + pk[k]);
        if (rx.IsMatch(path) && Total + zs[k] <= cap) {
          string dest = Path.Combine(outDir, "raw", path.Replace('/', '\\') + ".raw"); Directory.CreateDirectory(Path.GetDirectoryName(dest));
          File.WriteAllBytes(dest, ReadAt(fs, offs[k], (int)zs[k])); Total += zs[k]; copied++;
          manifest.WriteLine(name + "\t" + path + "\t" + ss[k] + "\t" + zs[k] + "\t" + pk[k] + "\t" + offs[k]); } }
      return name + ": " + named + " of " + paths.Count + " names found, " + copied + " files copied";
    } } }
'@
New-Item -ItemType Directory -Force -Path $out | Out-Null
$list = New-Object System.IO.StreamWriter (Join-Path $out 'all-files.tsv')
$manifest = New-Object System.IO.StreamWriter (Join-Path $out 'copied.tsv')
try {
  foreach ($d in Get-ChildItem -Path $game -Filter 'GAME*.DAT' | Sort-Object Name) {
    Write-Host ('Reading ' + $d.Name + '...')
    try { Write-Host ([DatX]::Run($d.FullName, $out, $pattern, $cap, $list, $manifest)) } catch { Write-Host ($d.Name + ': ' + $_.Exception.Message) -ForegroundColor Red }
  }
} finally { $list.Close(); $manifest.Close() }
Write-Host ''
Write-Host ('Done. Copied ' + [math]::Round([DatX]::Total / 1MB, 1) + ' MB into ' + $out) -ForegroundColor Green
