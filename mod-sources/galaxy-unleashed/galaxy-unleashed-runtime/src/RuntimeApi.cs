using System;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;

namespace OMP.LSWTSS;

#pragma warning disable 0649
public partial class GalaxyUnleashed
{
    class RuntimeApi()
    {
        readonly static JsonSerializerSettings _jsonSerializerSettings = new()
        {
            ContractResolver = new CamelCasePropertyNamesContractResolver()
        };

        public string FetchCharactersInfo(string argsAsJson)
        {
            if (_instance!._charactersInfo == null)
            {
                throw new System.InvalidOperationException();
            }

            return JsonConvert.SerializeObject(_instance!._charactersInfo, _jsonSerializerSettings);
        }

        public string FetchVehiclesInfo(string argsAsJson)
        {
            if (_instance!._vehiclesInfo == null)
            {
                throw new System.InvalidOperationException();
            }

            return JsonConvert.SerializeObject(_instance!._vehiclesInfo, _jsonSerializerSettings);
        }

        struct SpawnVehicleArgs
        {
            public string VehicleId;
        }

        public void SpawnVehicle(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SpawnVehicleArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._gameThreadActions.Enqueue(() =>
            {
                var vehicleInfo = _instance!._vehiclesInfo?.FirstOrDefault(vehicleInfo => vehicleInfo.Id == args.VehicleId);

                if (vehicleInfo != null)
                {
                    var _ = new SpawnVehicleTask(vehicleInfo);
                }
            });
        }

        struct SnapshotVehiclesArgs
        {
            public string Note;
        }

        public void SnapshotVehicles(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SnapshotVehiclesArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._gameThreadActions.Enqueue(() => _instance!.SnapshotVehicles(args.Note ?? ""));
        }

        public string FetchStarshipTuning(string argsAsJson)
        {
            return JsonConvert.SerializeObject(new { Steering = _instance!._starshipSteering, PlanetaryFlight = _instance!._starshipPlanetaryFlight }, _jsonSerializerSettings);
        }

        struct SetStarshipTuningArgs
        {
            public float? Steering;

            public bool? PlanetaryFlight;
        }

        public void SetStarshipTuning(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetStarshipTuningArgs>(argsAsJson, _jsonSerializerSettings);

            if (args.Steering is float steering && float.IsFinite(steering))
            {
                _instance!._starshipSteering = Math.Clamp(steering, 0.1f, 50f);
            }

            if (args.PlanetaryFlight is bool planetaryFlight)
            {
                _instance!._starshipPlanetaryFlight = planetaryFlight;
            }
        }

        public string FetchVehicleSpawnDistance(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._vehicleSpawnDistance, _jsonSerializerSettings);
        }

        struct SetVehicleSpawnDistanceArgs
        {
            public float Distance;
        }

        public void SetVehicleSpawnDistance(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetVehicleSpawnDistanceArgs>(argsAsJson, _jsonSerializerSettings);

            if (float.IsFinite(args.Distance) && args.Distance >= 0f && args.Distance <= 500f)
            {
                _instance!._vehicleSpawnDistance = args.Distance;
            }
        }

        public string FetchSpawnedVehiclesCount(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._spawnedVehicles.Count + _instance!._spawnVehicleTasks.Count, _jsonSerializerSettings);
        }

        public void RemoveSpawnedVehicles(string argsAsJson)
        {
            _instance!._gameThreadActions.Enqueue(() =>
            {
                foreach (var spawnVehicleTask in _instance!._spawnVehicleTasks.ToArray())
                {
                    spawnVehicleTask.Dispose();
                }

                foreach (var spawnedVehicle in _instance!._spawnedVehicles.ToArray())
                {
                    spawnedVehicle.Dispose();
                }
            });
        }

        public string FetchNpcSpawnersState(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._npcSpawners.Select(npcSpawner => npcSpawner.State).ToArray(), _jsonSerializerSettings);
        }

        public string FetchClosestNpcSpawnerInPlayerEntityRangeId(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._closestNpcSpawnerInPlayerEntityRange?.State?.Id ?? null, _jsonSerializerSettings);
        }

        struct SetIsNpcSpawnerEnabledArgs
        {
            public string NpcSpawnerId;

            public bool IsNpcSpawnerEnabled;
        }

        public void SetIsNpcSpawnerEnabled(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetIsNpcSpawnerEnabledArgs>(argsAsJson, _jsonSerializerSettings);

            var npcSpawner = _instance!._npcSpawners.FirstOrDefault(npcSpawner => npcSpawner.State.Id == args.NpcSpawnerId);

            if (npcSpawner != null)
            {
                npcSpawner.State.IsEnabled = args.IsNpcSpawnerEnabled;
            }
        }

        struct SetNpcSpawnerConfigArgs
        {
            public string NpcSpawnerId;

            public NpcSpawnerConfig NpcSpawnerConfig;
        }

        public void SetNpcSpawnerConfig(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetNpcSpawnerConfigArgs>(argsAsJson, _jsonSerializerSettings);

            var npcSpawner = _instance!._npcSpawners.FirstOrDefault(npcSpawner => npcSpawner.State.Id == args.NpcSpawnerId);

            if (npcSpawner != null)
            {
                npcSpawner.State.Config = args.NpcSpawnerConfig;
            }
        }

        struct DestroyNpcSpawnerArgs
        {
            public string NpcSpawnerId;
        }

        public void DestroyNpcSpawner(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<DestroyNpcSpawnerArgs>(argsAsJson, _jsonSerializerSettings);

            var npcSpawner = _instance!._npcSpawners.FirstOrDefault(npcSpawner => npcSpawner.State.Id == args.NpcSpawnerId);

            if (npcSpawner != null)
            {
                npcSpawner.ShouldBeDestroyed = true;
            }
        }

        public string FetchBattleState(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._battle.State, _jsonSerializerSettings);
        }

        struct SetIsBattleActiveArgs
        {
            public bool IsBattleActive;
        }

        public void SetIsBattleActive(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetIsBattleActiveArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._battle.State.IsActive = args.IsBattleActive;
        }

        public string FetchJetpackBoosterState(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._jetpackBooster.State, _jsonSerializerSettings);
        }

        struct SetIsJetpackBoosterEnabledArgs
        {
            public bool IsJetpackBoosterEnabled;
        }

        public void SetIsJetpackBoosterEnabled(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetIsJetpackBoosterEnabledArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._jetpackBooster.State.IsEnabled = args.IsJetpackBoosterEnabled;
        }

        struct SetJetpackBoosterConfigArgs
        {
            public JetpackBoosterConfig JetpackBoosterConfig;
        }

        public void SetJetpackBoosterConfig(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetJetpackBoosterConfigArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._jetpackBooster.State.Config = args.JetpackBoosterConfig;
        }

        public string FetchJumpBoosterState(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._jumpBooster.State, _jsonSerializerSettings);
        }

        struct SetIsJumpBoosterEnabledArgs
        {
            public bool IsJumpBoosterEnabled;
        }

        public void SetIsJumpBoosterEnabled(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetIsJumpBoosterEnabledArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._jumpBooster.State.IsEnabled = args.IsJumpBoosterEnabled;
        }

        struct SetJumpBoosterConfigArgs
        {
            public JumpBoosterConfig JumpBoosterConfig;
        }

        public void SetJumpBoosterConfig(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SetJumpBoosterConfigArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._jumpBooster.State.Config = args.JumpBoosterConfig;
        }

        public string FetchModeState(string argsAsJson)
        {
            return JsonConvert.SerializeObject(_instance!._modeState, _jsonSerializerSettings);
        }

        struct SwitchToPlayModeArgs
        {
        }

        public void SwitchToPlayMode(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SwitchToPlayModeArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._modeState = new PlayModeState
            {
            };
        }

        struct SwitchToMenuModeArgs
        {
            public MenuModeConfig MenuModeConfig;
        }

        public void SwitchToMenuMode(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SwitchToMenuModeArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._modeState = new MenuModeState
            {
                Config = args.MenuModeConfig
            };
        }

        struct SwitchToQuickSpawnNpcsModeArgs
        {
            public QuickSpawnNpcsModeConfig QuickSpawnNpcsModeConfig;
        }

        public void SwitchToQuickSpawnNpcsMode(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SwitchToQuickSpawnNpcsModeArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._modeState = new QuickSpawnNpcsModeState
            {
                Config = args.QuickSpawnNpcsModeConfig
            };
        }

        struct SwitchToCreateNpcSpawnersModeArgs
        {
            public CreateNpcSpawnersModeConfig CreateNpcSpawnersModeConfig;
        }

        public void SwitchToCreateNpcSpawnersMode(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SwitchToCreateNpcSpawnersModeArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._modeState = new CreateNpcSpawnersModeState
            {
                Config = args.CreateNpcSpawnersModeConfig
            };
        }

        struct SwitchToManageBattleFlagModeArgs
        {
        }

        public void SwitchToManageBattleFlagMode(string argsAsJson)
        {
            var args = JsonConvert.DeserializeObject<SwitchToManageBattleFlagModeArgs>(argsAsJson, _jsonSerializerSettings);

            _instance!._modeState = new ManageBattleFlagModeState
            {
            };
        }
    }
}
#pragma warning restore 0649