using System;
using System.Numerics;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // Turning of spawned starships: their SpaceDrive's angular speed and acceleration are multiplied by this.
    // Page Up / Page Down change it while playing; the Vehicles page's Settings tab too.
    float _starshipSteering = 1f;

    // experiment: SpaceDrive's "Planetary Flight" flag on spawned starships (off in the game's ships)
    bool _starshipPlanetaryFlight;

    void ChangeStarshipSteering(float factor)
    {
        _starshipSteering = Math.Clamp(_starshipSteering * factor, 0.1f, 50f);
    }

    // the drive of a starship: on its root or in its Drive child entity
    static SpaceDrive.NativeHandle FindSpaceDrive(ApiEntity.NativeHandle vehicle)
    {
        var drive = (SpaceDrive.NativeHandle)(nint)vehicle.FindComponentByTypeNameRecursive(SpaceDrive.Info.ApiClassName, true);

        if (drive != nint.Zero)
        {
            return drive;
        }

        var driveEntity = vehicle.FindChildEntity("Drive");

        return driveEntity == nint.Zero ? default : (SpaceDrive.NativeHandle)(nint)driveEntity.FindComponentByTypeName(SpaceDrive.Info.ApiClassName);
    }

    class StarshipTuning
    {
        SpaceDrive.NativeHandle _drive;   // not readonly: its properties are set

        readonly Vector3 _angularSpeed;

        readonly Vector3 _angularAcceleration;

        float _appliedSteering = 1f;

        bool _appliedPlanetaryFlight;

        StarshipTuning(SpaceDrive.NativeHandle drive)
        {
            _drive = drive;
            _angularSpeed = drive.AngularSpeedNativeData.ToVector3();
            _angularAcceleration = drive.AngularAccelerationForceNativeData.ToVector3();
            _appliedPlanetaryFlight = drive.PlanetaryFlight;
        }

        public static StarshipTuning? For(ApiEntity.NativeHandle vehicle)
        {
            try
            {
                var drive = FindSpaceDrive(vehicle);

                if (drive == nint.Zero)
                {
                    _instance!.LogVehicleSpawn("  no SpaceDrive found");

                    return null;
                }

                var tuning = new StarshipTuning(drive);

                _instance!.LogVehicleSpawn($"  SpaceDrive: angular speed {tuning._angularSpeed}, acceleration {tuning._angularAcceleration}, input sensitivity {drive.InputSensitivity}, planetary flight {drive.PlanetaryFlight}, max height {drive.MaxHeight}");

                return tuning;
            }
            catch (Exception e)
            {
                _instance!.LogVehicleSpawn($"  SpaceDrive unreadable: {e.Message}");

                return null;
            }
        }

        public void Apply(float steering, bool planetaryFlight)
        {
            if (steering != _appliedSteering)
            {
                _drive.AngularSpeedNativeData = (_angularSpeed * steering).ToVec3();
                _drive.AngularAccelerationForceNativeData = (_angularAcceleration * steering).ToVec3();
                _appliedSteering = steering;
            }

            if (planetaryFlight != _appliedPlanetaryFlight)
            {
                _drive.PlanetaryFlight = planetaryFlight;
                _appliedPlanetaryFlight = planetaryFlight;
            }
        }
    }
}
