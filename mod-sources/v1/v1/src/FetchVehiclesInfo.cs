using System.Collections.Generic;
using System.Linq;
using OMP.LSWTSS.CApi1;

namespace OMP.LSWTSS;

public static partial class V1
{
    // The rows of the "Vehicles" roster table, or null while the table isn't loaded. Rows that can't be read are skipped.
    // Call it on the game thread.
    public static VehicleInfo[]? FetchVehiclesInfo()
    {
        var vehiclesTable = _cApi1CollectablesTables.FirstOrDefault(table => table.GetName() == "Vehicles");

        if (vehiclesTable == nint.Zero)
        {
            return null;
        }

        var result = new List<VehicleInfo>();

        var rows = vehiclesTable.Values;

        for (var index = 0; index < rows.Length; index++)
        {
            try
            {
                var row = rows[(uint)index];
                var prefab = ((Collectables.GraphVal.NativeHandle)row.Values[1].ValueNativeData.SelfNativeDataRawPtr).Val2.ResourcePath1;

                if (string.IsNullOrEmpty(prefab))
                {
                    continue;
                }

                result.Add(new VehicleInfo
                {
                    EntryName = vehiclesTable.GetEntryName(index) ?? "",
                    NameStringId = ((Collectables.StringVal.NativeHandle)row.Values[4].ValueNativeData.SelfNativeDataRawPtr).Val ?? "",
                    Class = ((Collectables.EnumVal.NativeHandle)row.Values[2].ValueNativeData.SelfNativeDataRawPtr).Val.Index,
                    PrefabResourcePath = prefab,
                });
            }
            catch
            {
            }
        }

        return result.Count == 0 ? null : result.ToArray();
    }
}
