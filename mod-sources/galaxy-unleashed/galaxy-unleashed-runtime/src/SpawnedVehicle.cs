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

        public string Kind { get; }

        public SpawnedVehicle(ApiWorld.NativeHandle world, ApiEntity.NativeHandle vehiclePrefab, Vector3 position, float yawDegrees)
        {
            _entity = vehiclePrefab.Clone();

            _entity.SetNoSerialise();
            _entity.SetParent(world.GetSceneGraphRoot());

            var transform = (ApiTransformComponent.NativeHandle)_entity.FindComponentByTypeName(ApiTransformComponent.Info.ApiClassName);

            if (transform != nint.Zero)
            {
                transform.PositionNativeData = position.ToVec3();

                // face the way the player is going ("Local Eulers Degs" of the transform: pitch, yaw, roll)
                transform.LocalEulersDegsNativeData = new Vector3(0f, yawDegrees, 0f).ToVec3();
            }

            // a starship drives in space (SpaceDrive); every other roster vehicle moves on a planet
            Kind = _entity.FindComponentByTypeNameRecursive("SpaceDrive", false) != nint.Zero ? "space" : "ground";

            _instance!._spawnedVehicles.Add(this);
        }

        public void Update()
        {
            if (!_entity.IsActive())
            {
                Dispose();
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
