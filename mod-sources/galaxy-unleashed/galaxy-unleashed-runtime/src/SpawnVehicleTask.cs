using System;
using System.Collections.Generic;
using System.Numerics;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    readonly List<SpawnVehicleTask> _spawnVehicleTasks = [];

    // Loads a roster vehicle's prefab, then places a copy in front of the player (further away for a capital ship).
    class SpawnVehicleTask : IDisposable
    {
        public bool IsDisposed { get; private set; }

        readonly VehicleInfo _vehicleInfo;

        readonly V1.PrefabResource _prefabResource;

        public SpawnVehicleTask(VehicleInfo vehicleInfo)
        {
            _vehicleInfo = vehicleInfo;

            _prefabResource = new V1.PrefabResource(vehicleInfo.PrefabResourcePath);

            _instance!._spawnVehicleTasks.Add(this);
        }

        public void Update()
        {
            if (IsDisposed || !_prefabResource.FetchIsLoaded())
            {
                return;
            }

            var world = V1.GetCApi1CurrentApiWorld();

            if (world == nint.Zero || _instance!._playerEntityLastPosition == null)
            {
                return;
            }

            var distance = _vehicleInfo.Class switch
            {
                1 => 80f,
                2 => 6f,
                _ => 10f,
            };

            try
            {
                var vehicle = new SpawnedVehicle(world, _prefabResource.FetchCApi1Prefab(), _instance._playerEntityLastPosition.Value + _instance._playerHeading * distance + new Vector3(0f, 1f, 0f),
                    MathF.Atan2(_instance._playerHeading.X, _instance._playerHeading.Z) * 180f / MathF.PI);

                _instance.RememberVehicleKind(_vehicleInfo.PrefabResourcePath, vehicle.Kind);
            }
            catch (Exception e)
            {
                Console.WriteLine($"Galaxy Unleashed: could not spawn {_vehicleInfo.Id}: {e}");
            }

            Dispose();
        }

        public void Dispose()
        {
            if (IsDisposed)
            {
                return;
            }

            _instance!._spawnVehicleTasks.Remove(this);

            // the prefab stays loaded: V1.PrefabResource can't release it yet

            IsDisposed = true;
        }
    }
}
