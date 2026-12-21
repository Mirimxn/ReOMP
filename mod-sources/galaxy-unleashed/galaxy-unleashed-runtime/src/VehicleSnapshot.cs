using System;
using System.IO;
using System.Text;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // Debug: writes the components of the player entity and of every spawned vehicle (label, name, on/off) to
    // omp-data/galaxy-unleashed/vehicle-snapshots.log, to compare a starship before and after the game respawns the
    // player inside it (after which it steers on a planet).
    void SnapshotVehicles(string note)
    {
        var text = new StringBuilder();

        text.AppendLine($"===== {DateTime.Now:HH:mm:ss} {note}");

        // a component that is a child entity is found again by its name, and its own components listed under it
        void DumpComponents(ApiEntity.NativeHandle entity, int depth)
        {
            try
            {
                var index = 0;

                foreach (var component in entity.Components)
                {
                    var c = component;
                    var label = Safe(() => c.GetLabel());

                    text.AppendLine($"{new string(' ', 2 + depth * 4)}{index++,3} {label} | {Safe(() => c.Name)} | enabled {Safe(() => c.Enabled.ToString())} active {Safe(() => c.IsActive().ToString())}");

                    if (depth < 3 && label != "null" && !label.StartsWith("?"))
                    {
                        ApiEntity.NativeHandle child = default;

                        try
                        {
                            child = entity.FindChildEntity(label);
                        }
                        catch
                        {
                        }

                        if (child != nint.Zero)
                        {
                            DumpComponents(child, depth + 1);
                        }
                    }
                }
            }
            catch (Exception e)
            {
                text.AppendLine($"{new string(' ', 2 + depth * 4)}components unreadable: {e.Message}");
            }
        }

        void Dump(string title, ApiEntity.NativeHandle entity)
        {
            if (entity == nint.Zero)
            {
                text.AppendLine($"--- {title}: none");

                return;
            }

            text.AppendLine($"--- {title}: {Safe(() => entity.GetName())} active {Safe(() => entity.IsActive().ToString())}");

            DumpComponents(entity, 0);
        }

        Dump("player", FetchPlayerEntity());

        var number = 0;

        foreach (var vehicle in _spawnedVehicles.ToArray())
        {
            Dump($"spawned vehicle {++number} ({vehicle.Kind})", vehicle.Entity);
        }

        try
        {
            var path = Path.Combine(Environment.CurrentDirectory, "omp-data", "galaxy-unleashed", "vehicle-snapshots.log");

            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.AppendAllText(path, text.ToString());
        }
        catch
        {
        }
    }

    static string Safe(Func<string?> read)
    {
        try
        {
            return read() ?? "null";
        }
        catch (Exception e)
        {
            return "?" + e.GetType().Name;
        }
    }
}
