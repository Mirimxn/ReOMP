using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // Vehicles whose spawn crashed the game: before placing one its prefab path goes in vehicle-spawn-pending.txt, and
    // it is cleared once the vehicle has lived 30 frames. A path still pending at the next start crashed the game, and
    // joins vehicle-crashes.json; the Vehicles page marks it.
    static readonly string _vehicleDataDir = Path.Combine(Environment.CurrentDirectory, "omp-data", "galaxy-unleashed");

    static readonly string _pendingSpawnPath = Path.Combine(_vehicleDataDir, "vehicle-spawn-pending.txt");

    static readonly string _vehicleCrashesPath = Path.Combine(_vehicleDataDir, "vehicle-crashes.json");

    HashSet<string>? _vehicleCrashes;

    HashSet<string> FetchVehicleCrashes()
    {
        if (_vehicleCrashes != null)
        {
            return _vehicleCrashes;
        }

        _vehicleCrashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            if (File.Exists(_vehicleCrashesPath))
            {
                foreach (var path in JsonConvert.DeserializeObject<string[]>(File.ReadAllText(_vehicleCrashesPath)) ?? [])
                {
                    _vehicleCrashes.Add(path);
                }
            }

            if (File.Exists(_pendingSpawnPath))
            {
                var pending = File.ReadAllText(_pendingSpawnPath).Trim();

                File.Delete(_pendingSpawnPath);

                if (pending.Length > 0 && _vehicleCrashes.Add(pending))
                {
                    LogVehicleSpawn($"{pending} crashed the game last time it was spawned");
                    SaveVehicleCrashes();
                }
            }
        }
        catch (Exception e)
        {
            Console.WriteLine($"Galaxy Unleashed: vehicle crash list: {e.Message}");
        }

        return _vehicleCrashes;
    }

    void SaveVehicleCrashes()
    {
        try
        {
            Directory.CreateDirectory(_vehicleDataDir);
            File.WriteAllText(_vehicleCrashesPath, JsonConvert.SerializeObject(_vehicleCrashes, Formatting.Indented));
        }
        catch
        {
        }
    }

    void MarkSpawnPending(string? prefabResourcePath)
    {
        try
        {
            Directory.CreateDirectory(_vehicleDataDir);

            if (prefabResourcePath == null)
            {
                File.Delete(_pendingSpawnPath);
            }
            else
            {
                File.WriteAllText(_pendingSpawnPath, prefabResourcePath);
            }
        }
        catch
        {
        }
    }

    // a vehicle that spawned fine after all comes off the list
    void ClearVehicleCrash(string prefabResourcePath)
    {
        if (FetchVehicleCrashes().Remove(prefabResourcePath))
        {
            SaveVehicleCrashes();

            foreach (var vehicleInfo in _vehiclesInfo ?? [])
            {
                if (string.Equals(vehicleInfo.PrefabResourcePath, prefabResourcePath, StringComparison.OrdinalIgnoreCase))
                {
                    vehicleInfo.Crashed = false;
                }
            }
        }
    }
}
