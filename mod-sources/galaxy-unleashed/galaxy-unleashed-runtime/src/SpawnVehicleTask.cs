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
                // game units: a minifig is about 0.4 tall, so 2 is five minifigs away
                1 => 80f,
                _ => 2f,
            };

            try
            {
                // where the camera looks, at the player's height; the way the player last walked when the camera can't be read
                var playerPosition = _instance._playerEntityLastPosition.Value;
                // the view while playing (before the menu opened); the camera now and the walking heading are logged beside it
                var cameraNow = _instance.FetchCameraHeading(_instance.FetchPlayerEntity(), playerPosition);
                var heading = _instance._playCameraHeading ?? cameraNow ?? _instance._playerHeading;

                _instance.LogVehicleSpawn($"{_vehicleInfo.Id}: player at {playerPosition}, play camera {_instance._playCameraHeading?.ToString() ?? "none"}, camera now {cameraNow?.ToString() ?? "none"}, walking {_instance._playerHeading}; using {heading}");

                var vehicle = new SpawnedVehicle(world, _prefabResource.FetchCApi1Prefab(), playerPosition + heading * distance + new Vector3(0f, 1f, 0f),
                    MathF.Atan2(heading.X, heading.Z) * 180f / MathF.PI);

                _instance.RememberVehicleKind(_vehicleInfo.PrefabResourcePath, vehicle.Kind);
            }
            catch (Exception e)
            {
                Console.WriteLine($"Galaxy Unleashed: could not spawn {_vehicleInfo.Id}: {e}");

                _instance.LogVehicleSpawn($"{_vehicleInfo.Id}: could not spawn: {e.Message}");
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
