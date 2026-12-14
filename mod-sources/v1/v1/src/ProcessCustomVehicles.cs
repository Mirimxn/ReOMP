using System.Runtime.InteropServices;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public static partial class V1
{
    static readonly string _vehicleLogPath = Path.Combine(Environment.CurrentDirectory, "omp-custom-vehicles.log");

    
    static bool _vehicleDebugLog = false;

    static void VehicleDebug(string message)
    {
        if (_vehicleDebugLog) QueueVehicleLogLine(message); // file only: these come thousands per area
    }

    // The log is written by a background thread, so a line costs the game thread only a queue push. With
    // debugLog on, every file the game opens is logged, thousands per area; opening and closing the file for
    // each line (as before 0.3.1) stalled streaming and dropped frames in busy areas.
    static readonly System.Collections.Concurrent.BlockingCollection<string> _vehicleLogQueue = new();
    static int _vehicleLogWriterStarted;

    static void VehicleLog(string message)
    {
        Console.WriteLine($"[custom-vehicles] {message}");
        QueueVehicleLogLine(message);
    }

    static void QueueVehicleLogLine(string message)
    {
        try
        {
            if (System.Threading.Interlocked.Exchange(ref _vehicleLogWriterStarted, 1) == 0)
            {
                var thread = new System.Threading.Thread(WriteVehicleLog) { IsBackground = true, Name = "omp-custom-vehicles-log" };
                thread.Start();
            }
            _vehicleLogQueue.Add($"[{DateTime.Now:HH:mm:ss}] {message}");
        }
        catch { }
    }

    static void WriteVehicleLog()
    {
        try
        {
            using var writer = new StreamWriter(_vehicleLogPath, append: false); // new log every game session
            foreach (var line in _vehicleLogQueue.GetConsumingEnumerable())
            {
                writer.WriteLine(line);
                if (_vehicleLogQueue.Count == 0) writer.Flush();
            }
        }
        catch { }
    }

    enum ValueKind { Unknown, String, Graph, Bool, Int, Float, Enum }

    static unsafe ValueKind GetValueKind(nint valuePtr)
    {
        if (valuePtr == nint.Zero) return ValueKind.Unknown;
        var vtable = *(nint*)valuePtr;
        if (vtable == Collectables.StringVal.Info.NativeVtablePtr) return ValueKind.String;
        if (vtable == Collectables.GraphVal.Info.NativeVtablePtr) return ValueKind.Graph;
        if (vtable == Collectables.BoolVal.Info.NativeVtablePtr) return ValueKind.Bool;
        if (vtable == Collectables.IntVal.Info.NativeVtablePtr) return ValueKind.Int;
        if (vtable == Collectables.FloatVal.Info.NativeVtablePtr) return ValueKind.Float;
        if (vtable == Collectables.EnumVal.Info.NativeVtablePtr) return ValueKind.Enum;
        return ValueKind.Unknown;
    }

    // Column types by column name. The Vehicles table mirrors the Characters table,
    // whose types OMP's character code already relies on.
    static readonly Dictionary<string, ValueKind> _kindsByColumnName = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Collect State"] = ValueKind.Enum,
        ["VehicleClass"] = ValueKind.Enum,
        ["Graph"] = ValueKind.Graph,
        ["Alternative Graph"] = ValueKind.Graph,
        ["Cheap Graph"] = ValueKind.Graph,
        ["IconFileName"] = ValueKind.String,
        ["DisplayStringID"] = ValueKind.String,
        ["DescriptionStringID"] = ValueKind.String,
        ["SilhouetteIconName"] = ValueKind.String,
        ["CheatCode"] = ValueKind.String,
        ["IsNew"] = ValueKind.Bool,
        ["IsPlayable"] = ValueKind.Bool,
        ["Add to percentage"] = ValueKind.Bool,
        ["IsRideable"] = ValueKind.Bool,
        ["HasBeenRiddenByP1"] = ValueKind.Bool,
        ["HasBeenRiddenByP2"] = ValueKind.Bool,
        ["ShowOnCollect"] = ValueKind.Bool,
        ["Price"] = ValueKind.Int,
    };

    static ValueKind[] _columnKinds = [];

    static void ResolveColumnKinds(Collectables.Table.NativeHandle table, Collectables.EntryValues.NativeHandle sampleRow)
    {
        var n = (uint)sampleRow.Values.Length;
        _columnKinds = new ValueKind[n];
        for (uint c = 0; c < n; c++)
        {
            var typeName = GetValueTypeName(sampleRow, c);
            var byType = KindFromTypeName(typeName);
            var ptr = GetValuePtr(sampleRow, c);
            var byVtable = ptr == nint.Zero ? ValueKind.Unknown : GetValueKind(ptr);
            string? colName = null;
            try { colName = table.GetColumnName((int)c); } catch { }
            var byName = colName != null && _kindsByColumnName.TryGetValue(colName, out var k) ? k : ValueKind.Unknown;
            _columnKinds[c] = byType != ValueKind.Unknown ? byType : byVtable != ValueKind.Unknown ? byVtable : byName;
            VehicleDebug($"  col {c} [{colName}]: type '{typeName}' -> byType={byType} byVtable={byVtable} byName={byName} => {_columnKinds[c]}");
        }
    }

    static string? GetValueTypeName(Collectables.EntryValues.NativeHandle entry, uint column)
    {
        try { return entry.Values[column].ValueNativeData.SelfApiClass.AsApiType().GetName(); }
        catch { return null; }
    }

    static ValueKind KindFromTypeName(string? typeName)
    {
        if (typeName == null) return ValueKind.Unknown;
        if (typeName.EndsWith("StringVal", StringComparison.OrdinalIgnoreCase)) return ValueKind.String;
        if (typeName.EndsWith("GraphVal", StringComparison.OrdinalIgnoreCase)) return ValueKind.Graph;
        if (typeName.EndsWith("BoolVal", StringComparison.OrdinalIgnoreCase)) return ValueKind.Bool;
        if (typeName.EndsWith("IntVal", StringComparison.OrdinalIgnoreCase) && !typeName.EndsWith("UIntVal", StringComparison.OrdinalIgnoreCase)) return ValueKind.Int;
        if (typeName.EndsWith("FloatVal", StringComparison.OrdinalIgnoreCase)) return ValueKind.Float;
        if (typeName.EndsWith("EnumVal", StringComparison.OrdinalIgnoreCase)) return ValueKind.Enum;
        return ValueKind.Unknown;
    }

    static ValueKind KindOf(uint column) => column < _columnKinds.Length ? _columnKinds[column] : ValueKind.Unknown;

    static nint GetValuePtr(Collectables.EntryValues.NativeHandle entry, uint column)
    {
        // Each cell is a ClassObject { ApiClass* type; void* object }. Return the object pointer
        // (same path OMP's FetchCharactersInfo uses).
        return entry.Values[column].ValueNativeData.SelfNativeDataRawPtr;
    }

    // The first words of a cell object the API doesn't describe (LinkedCharacters, CollectableInfo, …), so template and
    // custom rows can be compared in the log while looking for why custom characters leave the party
    static string RawWords(nint p, int count)
    {
        try
        {
            var w = new long[count];
            System.Runtime.InteropServices.Marshal.Copy(p, w, 0, count);
            return string.Join(" ", w.Select(x => x.ToString("x16")));
        }
        catch (Exception e) { return $"(unreadable: {e.Message})"; }
    }

    // Cells of the richer column types (LinkedCharacters, CollectableInfo, Blip Data, …) know where they sit: the table
    // at +24, their column (u32) at +32 and row (u32) at +36. The game fills that in for its own rows, but AddEntry
    // leaves new rows' cells at table 0, row ffffffff, so whatever asks a cell for its row (the party, saving) gets
    // nothing for a custom character. Columns are bound only where two game rows show exactly that layout.
    static void BindCellOwners(Collectables.Table.NativeHandle table, string tableName)
    {
        int rows = table.Values.Length;
        if (rows < 3) return;
        var cols = (uint)table.Values[0].Values.Length;
        nint tablePtr = 0;
        var bindable = new List<uint>();
        bool Owned(uint r, uint c, out long w3)
        {
            w3 = 0;
            var p = GetValuePtr(table.Values[r], c);
            if (p == nint.Zero) return false;
            w3 = System.Runtime.InteropServices.Marshal.ReadInt64(p, 24);
            var col = (uint)System.Runtime.InteropServices.Marshal.ReadInt32(p, 32);
            var row = (uint)System.Runtime.InteropServices.Marshal.ReadInt32(p, 36);
            return w3 != 0 && col == c && row == r;
        }
        for (uint c = 0; c < cols; c++)
        {
            if (KindOf(c) != ValueKind.Unknown) continue;      // only the custom-data cells were seen with this layout
            if (Owned(0, c, out var a) && Owned(1, c, out var b) && a == b && (tablePtr == 0 || tablePtr == (nint)a))
            {
                tablePtr = (nint)a;
                bindable.Add(c);
            }
        }
        if (tablePtr == 0 || bindable.Count == 0) { VehicleLog($"Cell owners ({tableName}): no column with the owner layout"); return; }

        int bound = 0, stale = 0;
        for (uint r = 0; r < (uint)rows; r++)
            foreach (var c in bindable)
            {
                var p = GetValuePtr(table.Values[r], c);
                if (p == nint.Zero) continue;
                var w3 = System.Runtime.InteropServices.Marshal.ReadInt64(p, 24);
                var col = (uint)System.Runtime.InteropServices.Marshal.ReadInt32(p, 32);
                var row = (uint)System.Runtime.InteropServices.Marshal.ReadInt32(p, 36);
                if (w3 == 0 && row == 0xffffffff)
                {
                    System.Runtime.InteropServices.Marshal.WriteInt64(p, 24, (long)tablePtr);
                    System.Runtime.InteropServices.Marshal.WriteInt32(p, 32, (int)c);
                    System.Runtime.InteropServices.Marshal.WriteInt32(p, 36, (int)r);
                    bound++;
                }
                else if (w3 == (long)tablePtr && (row != r || col != c)) stale++;
            }
        VehicleLog($"Cell owners ({tableName}): bound {bound} cells of new rows in {bindable.Count} columns ({string.Join(",", bindable)}); {stale} game cells name another row");
    }

    static string DescribeValue(nint p, uint column)
    {
        if (p == nint.Zero) return "(null)";
        try
        {
            return KindOf(column) switch
            {
                ValueKind.String => $"string \"{((Collectables.StringVal.NativeHandle)p).Val}\"",
                ValueKind.Graph => $"graph {DescribeGraphHandle((Collectables.GraphVal.NativeHandle)p)} {DescribeGraphState((Collectables.GraphVal.NativeHandle)p)}",
                ValueKind.Bool => $"bool {((Collectables.BoolVal.NativeHandle)p).Val}",
                ValueKind.Int => $"int {((Collectables.IntVal.NativeHandle)p).Val}",
                ValueKind.Float => $"float {((Collectables.FloatVal.NativeHandle)p).Val}",
                ValueKind.Enum => $"enum #{((Collectables.EnumVal.NativeHandle)p).Val.Index}",
                _ => $"(custom data, not copied) raw {RawWords(p, 8)}",
            };
        }
        catch (Exception e)
        {
            return $"(error: {e.Message})";
        }
    }

    static string ApplyReplacements(CustomVehicleInfo info, string templatePath, string? value)
    {
        if (value == null) return "";
        if (templatePath.Length > 0 && string.Equals(value, templatePath, StringComparison.OrdinalIgnoreCase)) return MatchPathStyle(info.PrefabResourcePath, templatePath);
        foreach (var (from, to) in info.Replacements)
        {
            if (string.Equals(value, from, StringComparison.OrdinalIgnoreCase)) return to;
        }
        return value;
    }

    static bool IsCharactersTable(CustomVehicleInfo info) =>
        string.Equals(info.TableName, "Characters", StringComparison.OrdinalIgnoreCase);

    // Keep the new prefab path in the same style as the template's path
    // (".prefab" vs ".prefab_baked"), since the table may store either.
    static string MatchPathStyle(string path, string templatePath)
    {
        var t = templatePath.ToLowerInvariant();
        var p = path;
        if (t.EndsWith(".prefab") && p.EndsWith(".prefab_baked", StringComparison.OrdinalIgnoreCase))
            p = p[..^"_baked".Length];
        else if (t.EndsWith(".prefab_baked") && p.EndsWith(".prefab", StringComparison.OrdinalIgnoreCase))
            p += "_baked";
        return p;
    }

    static void CopyValue(CustomVehicleInfo info, string templatePath, nint src, nint dst, uint column)
    {
        var kind = KindOf(column);
        if (kind == ValueKind.Unknown || src == nint.Zero || dst == nint.Zero) return;

        switch (kind)
        {
            case ValueKind.String:
            {
                var d = (Collectables.StringVal.NativeHandle)dst;
                d.Val = ApplyReplacements(info, templatePath, ((Collectables.StringVal.NativeHandle)src).Val);
                break;
            }
            case ValueKind.Graph:
            {
                // Full copy of the template's handle: paths, resource ids and reference types
                var d = ((Collectables.GraphVal.NativeHandle)dst).Val2;
                var s = ((Collectables.GraphVal.NativeHandle)src).Val2;
                var path1 = ApplyReplacements(info, templatePath, s.ResourcePath1);
                var path2 = ApplyReplacements(info, templatePath, s.ResourcePath2);
                d.ResourcePath1 = path1;
                d.ResourcePath2 = path2;
                if (path1 == s.ResourcePath1) d.ResourceGuid1NativeData = s.ResourceGuid1NativeData;
                // Characters only for now: the vehicle mods already work with an empty id, and their
                // prefabs may still carry the id of the vanilla prefab they were copied from.
                else if (IsCharactersTable(info) && TryReadModResourceId(path1, out var id1, out var file1))
                {
                    // A replaced path (e.g. the new prefab) gets the id of the mod file, so the game
                    // never mistakes the new entry for the template it was copied from
                    d.ResourceGuid1NativeData = id1;
                    VehicleLog($"    graph '{path1}': resource id {GuidHex(id1)} (from {Path.GetFileName(file1)})");
                }
                if (path2 == s.ResourcePath2) d.ResourceGuid2NativeData = s.ResourceGuid2NativeData;
                else if (IsCharactersTable(info) && TryReadModResourceId(path2, out var id2, out _)) d.ResourceGuid2NativeData = id2;
                d.ReferenceType1 = s.ReferenceType1;
                d.ReferenceType2 = s.ReferenceType2;
                break;
            }
            case ValueKind.Bool:
            {
                var d = (Collectables.BoolVal.NativeHandle)dst;
                d.Val = ((Collectables.BoolVal.NativeHandle)src).Val;
                break;
            }
            case ValueKind.Int:
            {
                var d = (Collectables.IntVal.NativeHandle)dst;
                d.Val = ((Collectables.IntVal.NativeHandle)src).Val;
                break;
            }
            case ValueKind.Float:
            {
                var d = (Collectables.FloatVal.NativeHandle)dst;
                d.Val = ((Collectables.FloatVal.NativeHandle)src).Val;
                break;
            }
            case ValueKind.Enum:
            {
                var d = ((Collectables.EnumVal.NativeHandle)dst).Val;
                d.Index = ((Collectables.EnumVal.NativeHandle)src).Val.Index;
                break;
            }
        }
    }

    static void ApplyOverride(nint dst, string raw, uint column)
    {
        if (dst == nint.Zero) { VehicleLog("  override skipped: value is null"); return; }
        switch (KindOf(column))
        {
            case ValueKind.String: { var d = (Collectables.StringVal.NativeHandle)dst; d.Val = raw; break; }
            case ValueKind.Graph: SetGraphPath((Collectables.GraphVal.NativeHandle)dst, raw); break;
            case ValueKind.Bool: { var d = (Collectables.BoolVal.NativeHandle)dst; d.Val = raw.Trim().ToLowerInvariant() is "true" or "1"; break; }
            case ValueKind.Int: { var d = (Collectables.IntVal.NativeHandle)dst; d.Val = int.Parse(raw, CultureInfo.InvariantCulture); break; }
            case ValueKind.Float: { var d = (Collectables.FloatVal.NativeHandle)dst; d.Val = float.Parse(raw, CultureInfo.InvariantCulture); break; }
            case ValueKind.Enum: { var d = ((Collectables.EnumVal.NativeHandle)dst).Val; d.Index = int.Parse(raw, CultureInfo.InvariantCulture); break; }
            default: VehicleLog($"  override skipped: column type not supported"); break;
        }
    }

    // Returns the graph path that matched (preferring a prefab over a cheap/preview scene), or null.
    static string? FindTemplateMatch(Collectables.EntryValues.NativeHandle entry, string match)
    {
        string? firstMatch = null;
        for (uint c = 0; c < (uint)entry.Values.Length; c++)
        {
            var p = GetValuePtr(entry, c);
            if (KindOf(c) != ValueKind.Graph || p == nint.Zero) continue;
            var path = ((Collectables.GraphVal.NativeHandle)p).Val2.ResourcePath1;
            if (path == null || !path.Contains(match, StringComparison.OrdinalIgnoreCase)) continue;
            if (path.Contains(".prefab", StringComparison.OrdinalIgnoreCase)) return path;
            firstMatch ??= path;
        }
        return firstMatch;
    }

    static readonly List<string?> _collectablesTableNames = [];
    // Called from the Collectables.Table constructor hook, BEFORE the new table is added.
    // Only the most recently constructed table is read (once), so we never touch tables
    // the game may already have freed.
    static void ProcessCustomVehiclesIfNeeded()
    {
        if (_customVehiclesInfo.Count == 0) return;

        var count = _cApi1CollectablesTables.Count;
        if (count == 0 || _collectablesTableNames.Count >= count) return;

        while (_collectablesTableNames.Count < count - 1) _collectablesTableNames.Add(null);

        var index = count - 1;
        var table = _cApi1CollectablesTables[index];

        VehicleDebug($"table #{index}: reading name...");
        string? name;
        try { name = table.GetName(); }
        catch (Exception e) { VehicleLog($"table #{index}: GetName failed: {e.Message}"); name = null; }
        _collectablesTableNames.Add(name);
        VehicleDebug($"table #{index}: '{name}'");

        if (name == null || _processedCustomVehicleTables.Contains(name)) return;
        if (!_customVehiclesInfo.Any(v => string.Equals(v.TableName, name, StringComparison.OrdinalIgnoreCase))) return;

        _processedCustomVehicleTables.Add(name);

        try
        {
            ProcessCustomVehicleTable(table, name);
        }
        catch (Exception e)
        {
            VehicleLog($"ERROR while processing table '{name}': {e}");
        }
    }

    static string ColumnLabel(Collectables.Table.NativeHandle table, uint column)
    {
        try { return $"col {column} [{table.GetColumnName((int)column)}]"; }
        catch { return $"col {column}"; }
    }

    static string EntryLabel(Collectables.Table.NativeHandle table, uint row)
    {
        try { return table.GetEntryName((int)row) ?? "?"; }
        catch { return "?"; }
    }

    static uint? FindEntryIndex(Collectables.Table.NativeHandle table, string entryName)
    {
        var rows = (uint)table.Values.Length;
        for (var r = rows; r-- > 0;)
        {
            if (string.Equals(EntryLabel(table, r), entryName, StringComparison.Ordinal)) return r;
        }
        return null;
    }

    static void ProcessCustomVehicleTable(Collectables.Table.NativeHandle table, string tableName)
    {
        VehicleDebug($"'{tableName}': reading row count...");
        var rowCount = (uint)table.Values.Length;
        VehicleLog($"Table '{tableName}' found with {rowCount} rows");
        if (rowCount == 0) return;
        ResolveColumnKinds(table, table.Values[0]);
        VehicleDebug($"Column types: {string.Join(", ", _columnKinds.Select((k, i) => $"{i}={k}"))}");

        foreach (var enumColumn in new[] { "Collect State", "VehicleClass" })
        {
            try
            {
                var n = table.GetNumColumnEnumItems(enumColumn);
                var names = new List<string>();
                for (int i = 0; i < n; i++) names.Add($"{i}={table.GetColumnEnumItemName(enumColumn, i)}");
                VehicleDebug($"Enum '{enumColumn}': {string.Join(", ", names)}");
            }
            catch (Exception e) { VehicleLog($"Enum '{enumColumn}': could not read ({e.Message})"); }
        }

        try
        {
            int displayCol = FindColumn(table, "DisplayStringID"), iconCol = FindColumn(table, "IconFileName"), cheapCol = FindColumn(table, "Cheap Graph");
            if (displayCol >= 0)
            {
                VehicleDebug($"All '{tableName}' entries (entry / name key / icon / preview):");
                for (uint r = 0; r < rowCount; r++)
                {
                    string Str(int col)
                    {
                        if (col < 0) return "";
                        var p = GetValuePtr(table.Values[r], (uint)col);
                        if (p == nint.Zero) return "";
                        return KindOf((uint)col) == ValueKind.Graph ? ((Collectables.GraphVal.NativeHandle)p).Val2.ResourcePath1 ?? "" : ((Collectables.StringVal.NativeHandle)p).Val ?? "";
                    }
                    // (No text lookup here: the string tables may not be loaded yet.)
                    VehicleDebug($"  {r}: {EntryLabel(table, r)} / {Str(displayCol)} / {Str(iconCol)} / {Str(cheapCol)}");
                }
            }
        }
        catch (Exception e) { VehicleLog($"vehicle list dump failed: {e.Message}"); }

        // outfits are linked once every custom row exists, so a character can be an outfit of one from a mod that loads later
        var pendingOutfits = new List<(CustomVehicleInfo info, string? templatePath, uint row)>();
        foreach (var info in _customVehiclesInfo.Where(v => string.Equals(v.TableName, tableName, StringComparison.OrdinalIgnoreCase)))
        {
            VehicleDebug($"'{info.Id}': searching template '{info.TemplateMatch}'...");
            uint? templateIndex = null;
            string? templatePath = null;

            // First try the entry name (exact), then a prefab/graph path containing the text.
            for (uint r = 0; r < rowCount && templateIndex == null; r++)
            {
                if (string.Equals(EntryLabel(table, r), info.TemplateMatch, StringComparison.OrdinalIgnoreCase))
                {
                    templateIndex = r;
                    templatePath = FindTemplateMatch(table.Values[r], ".prefab") ?? "";
                }
            }
            for (uint r = 0; r < rowCount && templateIndex == null; r++)
            {
                var m = FindTemplateMatch(table.Values[r], info.TemplateMatch);
                if (m != null) { templateIndex = r; templatePath = m; }
            }

            if (templateIndex == null || templatePath == null)
            {
                VehicleLog($"Template '{info.TemplateMatch}' not found for '{info.Id}'. Entries and graph paths in this table:");
                for (uint r = 0; r < rowCount; r++)
                {
                    var e = table.Values[r];
                    VehicleLog($"  row {r}: '{EntryLabel(table, r)}'");
                    for (uint c = 0; c < (uint)e.Values.Length; c++)
                    {
                        var p = GetValuePtr(e, c);
                        if (KindOf(c) == ValueKind.Graph)
                            VehicleLog($"    {ColumnLabel(table, c)}: {((Collectables.GraphVal.NativeHandle)p).Val2.ResourcePath1}");
                    }
                }
                continue;
            }

            {
                var t = table.Values[templateIndex.Value];
                VehicleDebug($"Template row {templateIndex} '{EntryLabel(table, templateIndex.Value)}' (prefab '{templatePath}'):");
                for (uint c = 0; c < (uint)t.Values.Length; c++)
                    VehicleDebug($"  {ColumnLabel(table, c)}: {DescribeValue(GetValuePtr(t, c), c)}");
            }

            if (info.DryRun)
            {
                VehicleLog($"'{info.Id}': dryRun is on, NOT adding the entry. Set \"dryRun\": false to add it.");
                continue;
            }

            // Never add the same id twice (e.g. two mods using the same id)
            if (FindEntryIndex(table, info.EntryName) is uint existingIndex)
            {
                VehicleLog($"'{info.Id}': another mod already added a vehicle with this id (row {existingIndex}), skipped. Each vehicle needs a unique id.");
                continue;
            }

            VehicleDebug($"'{info.Id}': adding entry...");
            // AddEntry(name, x) calls AddEntry2(name, <zero GUID>, x): the row's own GUID is generated (AddEntry2's hook
            // makes it the UUID v5 of the entry name, the one the character maker writes into the prefab), and x goes
            // into a second GUID field that must stay empty (filling it locks the character and mixes up rows).
            var emptyGuid = new NuGuid.NativeData();
            unsafe
            {
                var emptyGuidNativeHandle = (NuGuid.NativeHandle)(&emptyGuid);
                table.AddEntry(info.EntryName, emptyGuidNativeHandle);
            }

            // Find the new row by its id: the last row is not always the one just added.
            if (FindEntryIndex(table, info.EntryName) is not uint newIndex)
            {
                VehicleLog($"ERROR: '{info.Id}' was not found in '{tableName}' after adding it (rows: {table.Values.Length}).");
                continue;
            }
            try
            {
                // entries: vector at table +0x48, 0x30 bytes each; the row GUID is at +0x10
                var entries = Marshal.ReadIntPtr((nint)table, 0x48);
                var gb = new byte[16];
                Marshal.Copy(entries + (nint)newIndex * 0x30 + 0x10, gb, 0, 16);
                var expected = GetCustomCharacterCApi1Guid(info.EntryName);
                var eb = new byte[16];
                unsafe { Marshal.Copy((nint)(&expected), eb, 0, 16); }
                VehicleLog($"'{info.Id}': row GUID {Convert.ToHexString(gb).ToLowerInvariant()}{(gb.SequenceEqual(eb) ? "" : $" (expected {Convert.ToHexString(eb).ToLowerInvariant()})")}");
            }
            catch (Exception e) { VehicleLog($"'{info.Id}': row GUID unreadable: {e.Message}"); }
            // Re-fetch both rows after AddEntry (the row vector may have been reallocated).
            var template = table.Values[templateIndex.Value];
            var created = table.Values[newIndex];

            VehicleDebug($"'{info.Id}': copying template values into row {newIndex}...");
            var columns = Math.Min((uint)template.Values.Length, (uint)created.Values.Length);
            for (uint c = 0; c < columns; c++)
            {
                try { CopyValue(info, templatePath, GetValuePtr(template, c), GetValuePtr(created, c), c); }
                catch (Exception e) { VehicleLog($"  col {c}: copy failed: {e.Message}"); }
            }

            foreach (var (key, raw) in info.ColumnOverrides)
            {
                int column = -1;
                if (!int.TryParse(key, out column))
                {
                    column = -1;
                    for (uint c = 0; c < columns; c++)
                    {
                        string? n = null;
                        try { n = table.GetColumnName((int)c); } catch { }
                        if (string.Equals(n, key, StringComparison.OrdinalIgnoreCase)) { column = (int)c; break; }
                    }
                }
                if (column < 0 || column >= columns) { VehicleLog($"  override '{key}': column not found"); continue; }
                try { ApplyOverride(GetValuePtr(created, (uint)column), raw, (uint)column); VehicleDebug($"  override {ColumnLabel(table, (uint)column)} = '{raw}'"); }
                catch (Exception e) { VehicleLog($"  override '{key}' failed: {e.Message}"); }
            }

            if (!string.IsNullOrEmpty(info.OutfitOf)) pendingOutfits.Add((info, templatePath, newIndex));

            // The icon of another entry (the character it was made from) instead of the template row's
            if (!string.IsNullOrEmpty(info.IconOf))
            {
                int iconCol = FindColumn(table, "IconFileName");
                if (iconCol >= 0 && FindEntryIndex(table, info.IconOf) is uint iconRow)
                {
                    try { CopyValue(info, templatePath, GetValuePtr(table.Values[iconRow], (uint)iconCol), GetValuePtr(created, (uint)iconCol), (uint)iconCol); VehicleLog($"  '{info.Id}' shows the icon of '{info.IconOf}'"); }
                    catch (Exception e) { VehicleLog($"  iconOf: copy failed: {e.Message}"); }
                }
                else VehicleLog($"  '{info.Id}': iconOf '{info.IconOf}' not found; it keeps its template's icon");
            }

            VehicleLog($"Added vehicle '{info.Id}' as '{info.EntryName}' to '{tableName}' (row {newIndex}, copied from '{EntryLabel(table, templateIndex.Value)}')");
            for (uint c = 0; c < columns; c++)
                VehicleDebug($"  {ColumnLabel(table, c)}: {DescribeValue(GetValuePtr(created, c), c)}");
        }

        try { BindCellOwners(table, tableName); }
        catch (Exception e) { VehicleLog($"Cell owners ({tableName}): {e.Message}"); }

        // An outfit shares its character's roster slot: the same BaseCharacter (col 7) and CharacterBaseNameID (col 10)
        // as that character's row, and it is not the slot's selected outfit (col 8).
        // (an outfit of another custom outfit is linked after that one, so it gets the final base)
        foreach (var (info, templatePath, row) in pendingOutfits.OrderBy(p => pendingOutfits.Any(q => string.Equals(q.info.EntryName, p.info.OutfitOf, StringComparison.OrdinalIgnoreCase)) ? 1 : 0))
            {
                var columns = (uint)table.Values[row].Values.Length;
                if (FindEntryIndex(table, info.OutfitOf) is uint ofIndex)
                {
                    var of = table.Values[ofIndex];
                    foreach (uint c in new uint[] { 7, 10 })
                        if (c < columns)
                            try { CopyValue(info, templatePath, GetValuePtr(of, c), GetValuePtr(table.Values[row], c), c); }
                            catch (Exception e) { VehicleLog($"  outfit col {c}: copy failed: {e.Message}"); }
                    if (8 < columns) try { ApplyOverride(GetValuePtr(table.Values[row], 8), "false", 8); } catch (Exception e) { VehicleLog($"  outfit col 8: {e.Message}"); }
                    VehicleLog($"  '{info.Id}' is an outfit of '{info.OutfitOf}' (row {ofIndex})");
                }
                else
                {
                    // (not in the game's table, and no mod adds it)
                    VehicleLog($"  '{info.Id}': outfitOf '{info.OutfitOf}' not found; it gets a slot of its own");
                    try
                    {
                        ApplyOverride(GetValuePtr(table.Values[row], 7), info.EntryName, 7);
                        ApplyOverride(GetValuePtr(table.Values[row], 8), "true", 8);
                        // its slot is named after it (CharacterBaseNameID = its DisplayStringID), as without outfitOf
                        if (GetValuePtr(table.Values[row], 4) is var nameCell && nameCell != nint.Zero)
                            ApplyOverride(GetValuePtr(table.Values[row], 10), ((Collectables.StringVal.NativeHandle)nameCell).Val ?? "", 10);
                    }
                    catch (Exception e) { VehicleLog($"  own slot: {e.Message}"); }
                }
            }

        try { AssignCustomVehiclePreviews(table, tableName); }
        catch (Exception e) { VehicleLog($"Vehicle previews: FAILED: {e}"); }

        if (string.Equals(tableName, "Characters", StringComparison.OrdinalIgnoreCase))
        {
            try { WriteRosterList(table); }
            catch (Exception e) { VehicleLog($"Roster list: could not write it: {e.Message}"); }
        }

        try { WritePreviewBaseList(table); }
        catch (Exception e) { VehicleLog($"Vehicle previews: could not write the preview base list: {e.Message}"); }
    }
}
