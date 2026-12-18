using System;
using System.IO;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // what the vehicle spawner did, to find out where vehicles go: omp-data/galaxy-unleashed/vehicle-spawns.log
    static readonly string _vehicleSpawnLogPath = Path.Combine(Environment.CurrentDirectory, "omp-data", "galaxy-unleashed", "vehicle-spawns.log");

    void LogVehicleSpawn(string line)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_vehicleSpawnLogPath)!);
            File.AppendAllText(_vehicleSpawnLogPath, $"{DateTime.Now:HH:mm:ss} {line}{Environment.NewLine}");
        }
        catch
        {
        }
    }
}
