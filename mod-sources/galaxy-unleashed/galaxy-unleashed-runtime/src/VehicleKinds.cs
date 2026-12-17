using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // Ground or space, by prefab path, learnt from the vehicles spawned so far and kept between sessions: the roster
    // doesn't say it (its VehicleClass is only Regular, Capital or Micro), the vehicle's prefab does (a SpaceDrive).
    static readonly string _vehicleKindsFilePath = Path.Combine(Environment.CurrentDirectory, "omp-data", "galaxy-unleashed", "vehicle-kinds.json");

    Dictionary<string, string>? _vehicleKinds;

    Dictionary<string, string> FetchVehicleKinds()
    {
        if (_vehicleKinds != null)
        {
            return _vehicleKinds;
        }

        try
        {
            if (File.Exists(_vehicleKindsFilePath))
            {
                _vehicleKinds = JsonConvert.DeserializeObject<Dictionary<string, string>>(File.ReadAllText(_vehicleKindsFilePath));
            }
        }
        catch (Exception e)
        {
            Console.WriteLine($"Galaxy Unleashed: could not read {_vehicleKindsFilePath}: {e.Message}");
        }

        _vehicleKinds ??= new Dictionary<string, string>();
        _vehicleKinds = new Dictionary<string, string>(_vehicleKinds, StringComparer.OrdinalIgnoreCase);

        return _vehicleKinds;
    }

    void RememberVehicleKind(string prefabResourcePath, string kind)
    {
        var kinds = FetchVehicleKinds();

        if (kinds.TryGetValue(prefabResourcePath, out var known) && known == kind)
        {
            return;
        }

        kinds[prefabResourcePath] = kind;

        foreach (var vehicleInfo in _vehiclesInfo ?? [])
        {
            if (string.Equals(vehicleInfo.PrefabResourcePath, prefabResourcePath, StringComparison.OrdinalIgnoreCase))
            {
                vehicleInfo.Kind = kind;
            }
        }

        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_vehicleKindsFilePath)!);
            File.WriteAllText(_vehicleKindsFilePath, JsonConvert.SerializeObject(kinds, Formatting.Indented));
        }
        catch (Exception e)
        {
            Console.WriteLine($"Galaxy Unleashed: could not write {_vehicleKindsFilePath}: {e.Message}");
        }
    }
}
