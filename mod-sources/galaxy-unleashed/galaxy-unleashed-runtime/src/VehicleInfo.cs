namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    class VehicleInfo
    {
        public required string Id;

        public required string Name;

        public required string PrefabResourcePath;

        // the roster's VehicleClass: 0 = Regular, 1 = Capital, 2 = Micro
        public required int Class;

        // "ground" or "space" once the vehicle has been spawned (its prefab tells), otherwise null
        public string? Kind;

        // its spawn crashed the game before
        public bool Crashed;
    }
}
