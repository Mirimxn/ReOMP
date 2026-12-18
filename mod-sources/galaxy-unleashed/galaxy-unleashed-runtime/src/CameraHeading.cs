using System;
using System.Numerics;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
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

            var cameraPosition = FetchEntityPosition(cameraEntity);

            if (cameraPosition == null)
            {
                return null;
            }

            var direction = playerPosition - cameraPosition.Value;

            LogVehicleSpawn($"  camera at {cameraPosition.Value}");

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
            Console.WriteLine($"Galaxy Unleashed: camera direction unavailable: {e.Message}");

            return null;
        }
    }
}
