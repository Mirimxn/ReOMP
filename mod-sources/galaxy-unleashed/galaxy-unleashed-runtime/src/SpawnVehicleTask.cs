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

            // game units (a minifig is about 0.4 tall), set on the menu's Vehicles page; capital ships at least 80 away
            var distance = _vehicleInfo.Class == 1 ? MathF.Max(80f, _instance._vehicleSpawnDistance) : _instance._vehicleSpawnDistance;

            _instance.LogVehicleSpawn($"{_vehicleInfo.Id}: prefab loaded, placing");

            try
            {
                // where the camera looks, at the player's height; the way the player last walked when the camera can't be read
                var playerPosition = _instance._playerEntityLastPosition.Value;
                // the camera's view, else the way the player last walked (reading the camera every few frames crashed the game while a level loaded)
                Vector3? cameraNow = null;   // reading the camera's world matrix crashed the game (0.20.65), and its Position read the same direction wherever the view turned
                var heading = cameraNow ?? _instance._playerHeading;

                _instance.LogVehicleSpawn($"{_vehicleInfo.Id}: player at {playerPosition}, camera now {cameraNow?.ToString() ?? "none"}, walking {_instance._playerHeading}; using {heading}");

                var parent = _instance.FetchPlayerParentEntity();

                _instance.LogVehicleSpawn($"  parent {(parent == nint.Zero ? "world root" : parent.GetName())}");

                // never on top of a vehicle spawned before: two vehicles started inside each other crashed the game
                // (a V35 landspeeder placed on a speeder bike spawned at the same spot seconds earlier)
                // at the player's feet height (+0.1): hovering vehicles and starships stay at the height they start at, so 1 unit up left them floating
                var spot = playerPosition + heading * distance + new Vector3(0f, 0.1f, 0f);

                for (var tries = 0; tries < 12; tries++)
                {
                    var clear = true;

                    foreach (var other in _instance._spawnedVehicles)
                    {
                        if (other.Position is Vector3 at && Vector2.Distance(new Vector2(at.X, at.Z), new Vector2(spot.X, spot.Z)) < 3f)
                        {
                            clear = false;

                            break;
                        }
                    }

                    if (clear)
                    {
                        break;
                    }

                    spot += heading * 3f;
                }

                _instance.MarkSpawnPending(_vehicleInfo.PrefabResourcePath);

                var vehicle = new SpawnedVehicle(world, parent, _prefabResource.FetchCApi1Prefab(), spot,
                    MathF.Atan2(heading.X, heading.Z) * 180f / MathF.PI)
                {
                    PrefabResourcePath = _vehicleInfo.PrefabResourcePath,
                };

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
