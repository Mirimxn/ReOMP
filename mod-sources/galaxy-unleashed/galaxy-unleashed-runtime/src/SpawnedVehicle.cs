using System;
using System.Collections.Generic;
using System.Numerics;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    readonly List<SpawnedVehicle> _spawnedVehicles = [];

    // A copy of a roster vehicle's prefab placed in the world, like the NPCs of the character spawner.
    class SpawnedVehicle : IDisposable
    {
        public bool IsDisposed { get; private set; }

        readonly ApiEntity.NativeHandle _entity;

        public ApiEntity.NativeHandle Entity => _entity;

        public string Kind { get; }

        public string? PrefabResourcePath { get; init; }

        StarshipTuning? _tuning;

        public SpawnedVehicle(ApiWorld.NativeHandle world, ApiEntity.NativeHandle parent, ApiEntity.NativeHandle vehiclePrefab, Vector3 position, float yawDegrees)
        {
            _entity = vehiclePrefab.Clone();

            _entity.SetNoSerialise();
            // under the player's own parent: transform positions are local to the parent, and the player's parent sat
            // away from the world root, so vehicles placed at the player's (local) position showed up off to one side
            _entity.SetParent(parent != nint.Zero ? parent : world.GetSceneGraphRoot());

            var transform = (ApiTransformComponent.NativeHandle)_entity.FindComponentByTypeName(ApiTransformComponent.Info.ApiClassName);

            if (transform != nint.Zero)
            {
                transform.PositionNativeData = position.ToVec3();

                // face the way the player is going ("Local Eulers Degs" of the transform: pitch, yaw, roll)
                transform.LocalEulersDegsNativeData = new Vector3(0f, yawDegrees, 0f).ToVec3();
            }

            // a starship drives in space; the gunship's prefab has all of these, a ground vehicle none
            Kind = "ground";

            foreach (var spaceClassName in new[] { "SpaceDrive", "SpaceFlightMode", "VehicleSpaceDriveMoveContext", "FlyingVehicleSafePositionType" })
            {
                if (_entity.FindComponentByTypeNameRecursive(spaceClassName, false) != nint.Zero || _entity.FindComponentByTypeNameRecursive(spaceClassName, true) != nint.Zero)
                {
                    Kind = "space";

                    break;
                }
            }

            _transform = transform;

            _instance!.LogVehicleSpawn($"spawned at {position} yaw {yawDegrees:0} kind {Kind}; reads back {FetchPosition()}");

            _instance!._spawnedVehicles.Add(this);
        }

        readonly ApiTransformComponent.NativeHandle _transform;

        int _age;

        public Vector3? Position => _transform == nint.Zero ? null : _transform.PositionNativeData.ToVector3();

        string FetchPosition() => _transform == nint.Zero ? "?" : _transform.PositionNativeData.ToVector3().ToString();

        public void Update()
        {
            if (!_entity.IsActive())
            {
                _instance!.LogVehicleSpawn($"  went inactive after {_age} frames");

                Dispose();

                return;
            }

            _age++;

            if (_age == 2 && Kind == "space")
            {
                _tuning = StarshipTuning.For(_entity);
            }

            if (_tuning != null && _age % 15 == 0)
            {
                try
                {
                    _tuning.Apply(_instance!._starshipSteering, _instance._starshipPlanetaryFlight);
                }
                catch (Exception e)
                {
                    _instance!.LogVehicleSpawn($"  steering not applied: {e.Message}");
                    _tuning = null;
                }
            }

            if (_age == 30 && PrefabResourcePath != null)
            {
                _instance!.MarkSpawnPending(null);
                _instance.ClearVehicleCrash(PrefabResourcePath);
            }

            if (_age == 1 || _age == 30 || _age == 300)
            {
                _instance!.LogVehicleSpawn($"  after {_age} frames at {FetchPosition()}");
            }
        }

        public void Dispose()
        {
            if (IsDisposed)
            {
                return;
            }

            _instance!._spawnedVehicles.Remove(this);

            if (_entity.IsActive())
            {
                _entity.DeferredDelete();
            }

            IsDisposed = true;
        }
    }
}
