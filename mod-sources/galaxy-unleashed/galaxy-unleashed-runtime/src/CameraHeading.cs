using System;
using System.Numerics;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // the camera's heading while playing, sampled now and then: with the menu open the game may hold the camera still
    Vector3? _playCameraHeading;

    int _cameraSampleCountdown;

    void UpdateCameraHeading()
    {
        if (_modeState is MenuModeState || _playerEntityLastPosition == null || --_cameraSampleCountdown > 0)
        {
            return;
        }

        _cameraSampleCountdown = 10;

        _sampling = true;
        _playCameraHeading = FetchCameraHeading(FetchPlayerEntity(), _playerEntityLastPosition.Value) ?? _playCameraHeading;
        _sampling = false;
    }

    bool _sampling;

    // The flat direction the game camera looks in, taken from the camera's position: a third-person camera sits behind
    // the player and looks at them, so camera → player points the way the camera faces. Null when the camera can't be
    // found or sits on the player (first person); the caller then uses the walking heading.
    Vector3? FetchCameraHeading(ApiEntity.NativeHandle playerEntity, Vector3 playerPosition)
    {
        try
        {
            var gtObject = GTObject.GetFrom(playerEntity);

            if (gtObject == nint.Zero)
            {
                return null;
            }

            var renderCamera = gtObject.GetPlayerRenderCamera();

            if (renderCamera == nint.Zero)
            {
                return null;
            }

            var cameraEntity = renderCamera.GetParent();

            if (cameraEntity == nint.Zero)
            {
                return null;
            }

            var cameraTransform = (ApiTransformComponent.NativeHandle)cameraEntity.FindComponentByTypeName(ApiTransformComponent.Info.ApiClassName);

            if (cameraTransform == nint.Zero)
            {
                return null;
            }

            // the camera's Position is relative to a rig that follows and turns with the player (it read a fixed 17 m
            // "south" of them whatever the view), so take the place from its world matrix: the translation is either
            // the last row or the last column, whichever lies at a camera's distance from the player
            var nativeMatrix = cameraTransform.GetWorldMatrix();
            var matrix = System.Runtime.CompilerServices.Unsafe.As<Mtx.NativeData, Matrix4x4>(ref nativeMatrix);
            var rowTranslation = new Vector3(matrix.M41, matrix.M42, matrix.M43);
            var columnTranslation = new Vector3(matrix.M14, matrix.M24, matrix.M34);

            if (!_sampling) LogVehicleSpawn($"  camera local {cameraTransform.PositionNativeData.ToVector3()}, world row {rowTranslation}, column {columnTranslation}");

            static bool Plausible(Vector3 at, Vector3 player) { var d = Vector3.Distance(at, player); return d > 0.5f && d < 80f; }

            Vector3? cameraPosition = Plausible(rowTranslation, playerPosition) ? rowTranslation : Plausible(columnTranslation, playerPosition) ? columnTranslation : null;

            if (cameraPosition == null)
            {
                return null;
            }

            var direction = playerPosition - cameraPosition.Value;

            if (!_sampling) LogVehicleSpawn($"  camera at {cameraPosition.Value}");

            direction.Y = 0;

            var length = direction.Length();

            if (length < 0.5f || length > 200f)
            {
                return null;
            }

            return direction / length;
        }
        catch (Exception e)
        {
            if (!_sampling) Console.WriteLine($"Galaxy Unleashed: camera direction unavailable: {e.Message}");

            return null;
        }
    }
}
