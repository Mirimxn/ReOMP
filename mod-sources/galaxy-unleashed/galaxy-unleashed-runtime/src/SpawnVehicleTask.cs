using System;
using System.Collections.Generic;
using System.Numerics;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    readonly List<SpawnVehicleTask> _spawnVehicleTasks = [];

    // Loads a roster vehicle's prefab, then places a copy where the camera looks, in front of the player (further away for a capital ship).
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
                2 => 2f,
                _ => 3f,
            };

            try
            {
                // where the camera looks, at the player's height; the way the player last walked when the camera can't be read
                var playerPosition = _instance._playerEntityLastPosition.Value;
                var heading = _instance.FetchCameraHeading(_instance.FetchPlayerEntity(), playerPosition) ?? _instance._playerHeading;

                var vehicle = new SpawnedVehicle(world, _prefabResource.FetchCApi1Prefab(), playerPosition + heading * distance + new Vector3(0f, 0.2f, 0f),
                    MathF.Atan2(heading.X, heading.Z) * 180f / MathF.PI);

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
