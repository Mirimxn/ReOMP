using System.Linq;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    void Update()
    {
        UpdateOverlay();

        var currentApiWorld = V1.GetCApi1CurrentApiWorld();

        if (currentApiWorld == nint.Zero)
        {
            return;
        }

        using (new ProcessingScope())
        {
            _jetpackBooster.Update();

            _jumpBooster.Update();

            UpdateCharactersInfo();

            UpdateVehiclesInfo();

            RunGameThreadActions();

            _playerEntityLastPosition = FetchPlayerEntityPosition();

            UpdatePlayerHeading();

            UpdateCameraHeading();

            _closestNpcSpawnerInPlayerEntityRange = _npcSpawners
                .Where(npcSpawner => npcSpawner.IsInPlayerEntityRange)
                .OrderBy(npcSpawner => npcSpawner.DistanceToPlayerEntity)
                .FirstOrDefault();

            foreach (var npcSpawner in _npcSpawners.ToArray())
            {
                npcSpawner.Update();
            }

            foreach (var spawnNpcTask in _spawnNpcTasks.ToArray())
            {
                spawnNpcTask.Update();
            }

            foreach (var npc in _npcs.ToArray())
            {
                npc.Update();
            }

            foreach (var spawnVehicleTask in _spawnVehicleTasks.ToArray())
            {
                spawnVehicleTask.Update();
            }

            foreach (var spawnedVehicle in _spawnedVehicles.ToArray())
            {
                spawnedVehicle.Update();
            }

            _battle.Update();
        }
    }
}