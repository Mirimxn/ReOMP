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

        void Dump(string title, ApiEntity.NativeHandle entity)
        {
            if (entity == nint.Zero)
            {
                text.AppendLine($"--- {title}: none");

                return;
            }

            text.AppendLine($"--- {title}: {Safe(() => entity.GetName())} active {Safe(() => entity.IsActive().ToString())}");

            try
            {
                var index = 0;

                foreach (var component in entity.Components)
                {
                    var c = component;

                    text.AppendLine($"  {index++,3} {Safe(() => c.GetLabel())} | {Safe(() => c.Name)} | enabled {Safe(() => c.Enabled.ToString())} active {Safe(() => c.IsActive().ToString())}");
                }
            }
            catch (Exception e)
            {
                text.AppendLine($"  components unreadable: {e.Message}");
            }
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
