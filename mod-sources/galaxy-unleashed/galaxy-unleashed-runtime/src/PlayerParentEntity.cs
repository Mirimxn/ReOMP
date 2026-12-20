using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // the entity whose transform the player's position is relative to, or zero for the world root
    ApiEntity.NativeHandle FetchPlayerParentEntity()
    {
        var playerEntity = FetchPlayerEntity();

        if (playerEntity == nint.Zero)
        {
            return default;
        }

        var transform = (ApiTransformComponent.NativeHandle)playerEntity.FindComponentByTypeName(ApiTransformComponent.Info.ApiClassName);

        if (transform == nint.Zero)
        {
            return default;
        }

        var parentTransform = transform.ParentTransform;

        if (parentTransform == nint.Zero)
        {
            return default;
        }

        return parentTransform.GetParent();
    }
}
