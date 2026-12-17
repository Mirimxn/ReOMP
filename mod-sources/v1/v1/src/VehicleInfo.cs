namespace OMP.LSWTSS;

public static partial class V1
{
    // A row of the game's "Vehicles" roster table (custom vehicles registered by mods included).
    public class VehicleInfo
    {
        // the row's entry name, e.g. "Republic_Gunship"
        public required string EntryName { get; set; }

        public required string NameStringId { get; set; }

        // VehicleClass column: 0 = Regular, 1 = Capital, 2 = Micro
        public required int Class { get; set; }

        public required string PrefabResourcePath { get; set; }
    }
}
