using System.Linq;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    VehicleInfo[]? _vehiclesInfo;

    int _vehiclesInfoRefreshCountdown;

    // read on the game thread, again now and then: mods add custom vehicles to the roster after it loads
    void UpdateVehiclesInfo()
    {
        if (_vehiclesInfo != null && --_vehiclesInfoRefreshCountdown > 0)
        {
            return;
        }

        _vehiclesInfoRefreshCountdown = 600;

        var v1VehiclesInfo = V1.FetchVehiclesInfo();

        if (v1VehiclesInfo == null)
        {
            return;
        }

        if (_vehiclesInfo != null && _vehiclesInfo.Length == v1VehiclesInfo.Length)
        {
            return;
        }

        var kinds = FetchVehicleKinds();
        var crashes = FetchVehicleCrashes();

        _vehiclesInfo = v1VehiclesInfo
            .Select(v1VehicleInfo =>
            {
                var name = string.IsNullOrEmpty(v1VehicleInfo.NameStringId) ? null : V1.TranslateString(v1VehicleInfo.NameStringId);

                return new VehicleInfo
                {
                    Id = v1VehicleInfo.EntryName,
                    Name = string.IsNullOrWhiteSpace(name) ? v1VehicleInfo.EntryName : name,
                    PrefabResourcePath = v1VehicleInfo.PrefabResourcePath,
                    Class = v1VehicleInfo.Class,
                    Kind = kinds.TryGetValue(v1VehicleInfo.PrefabResourcePath, out var kind) ? kind : null,
                    Crashed = crashes.Contains(v1VehicleInfo.PrefabResourcePath),
                };
            })
            .GroupBy(vehicleInfo => vehicleInfo.Id)
            .Select(group => group.First())
            .ToArray();
    }
}
