using System.Numerics;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // The direction the player last moved in (flat, Y is up): a character faces where it walks, and the C API has no
    // tested way to read an entity's rotation yet. +Z until the player moves.
    Vector3 _playerHeading = Vector3.UnitZ;

    Vector3? _playerHeadingSamplePosition;

    void UpdatePlayerHeading()
    {
        if (_playerEntityLastPosition == null)
        {
            return;
        }

        var position = _playerEntityLastPosition.Value;

        if (_playerHeadingSamplePosition == null)
        {
            _playerHeadingSamplePosition = position;

            return;
        }

        var delta = position - _playerHeadingSamplePosition.Value;

        delta.Y = 0;

        var length = delta.Length();

        if (length > 20f)
        {
            // a teleport or a new level: start again
            _playerHeadingSamplePosition = position;
        }
        else if (length > 0.3f)
        {
            _playerHeading = delta / length;
            _playerHeadingSamplePosition = position;
        }
    }
}
