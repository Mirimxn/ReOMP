import { createFileRoute } from "@tanstack/react-router";
import {
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  useMemo,
  useState,
} from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@/components/ui/table";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  getVehicleClassName,
  removeSpawnedVehicles,
  setStarshipTuning,
  setVehicleSpawnDistance,
  snapshotVehicles,
  spawnVehicle,
  useSpawnedVehiclesCount,
  useStarshipTuning,
  useVehicleSpawnDistance,
  useVehiclesInfo,
} from "@/lib/runtime-api";

export const Route = createFileRoute("/menu-mode/menu/vehicles/")({
  component: RouteComponent,
  staticData: {
    menuPage: {
      name: "Vehicles",
      prevPageFullPath: "/menu-mode/menu",
    },
  },
});

type KindFilter = "all" | "ground" | "space" | "unknown";

const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ground", label: "Ground" },
  { value: "space", label: "Space" },
  { value: "unknown", label: "Not spawned yet" },
];

function SpawnTab() {
  const vehiclesInfo = useVehiclesInfo();

  const spawnedVehiclesCount = useSpawnedVehiclesCount();

  const [search, setSearch] = useState("");

  const [kindFilter, setKindFilter] = useState<KindFilter>("all");

  const shownVehiclesInfo = useMemo(
    () => {
      const words = search.toLowerCase().split(/\s+/).filter(word => word.length > 0);

      return vehiclesInfo
        .filter(vehicleInfo => kindFilter === "all" || (kindFilter === "unknown" ? vehicleInfo.kind === null : vehicleInfo.kind === kindFilter))
        .filter(vehicleInfo => words.every(word => (vehicleInfo.name + " " + vehicleInfo.id).toLowerCase().includes(word)))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    [
      vehiclesInfo,
      search,
      kindFilter,
    ],
  );

  return (
    <Card className="flex size-full flex-col">
      <CardHeader>
        <CardTitle>Spawn Vehicles</CardTitle>
        <CardDescription>
          A vehicle appears in front of you, the way you last walked, at the distance set in Settings. Ground or Space shows once a vehicle has been spawned. Starships only steer in space: on a planet they can just speed up and brake.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex grow flex-col gap-4 overflow-hidden">
        <div className="flex flex-row gap-2">
          <Input
            placeholder="Search vehicles"
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          {
            KIND_FILTERS.map(filter => (
              <Button
                key={filter.value}
                variant={kindFilter === filter.value ? "default" : "outline"}
                onClick={() => setKindFilter(filter.value)}
              >
                {filter.label}
              </Button>
            ))
          }
        </div>
        <div className="grow overflow-y-auto">
          <Table>
            <TableBody>
              {
                shownVehiclesInfo.map(vehicleInfo => (
                  <TableRow key={vehicleInfo.id}>
                    <TableCell className="font-bold">{vehicleInfo.name}</TableCell>
                    <TableCell>
                      <div className="flex flex-row gap-2">
                        <Badge variant="outline">{getVehicleClassName(vehicleInfo.class)}</Badge>
                        {
                          vehicleInfo.kind === null
                            ? <></>
                            : <Badge variant="secondary">{vehicleInfo.kind === "space" ? "Space" : "Ground"}</Badge>
                        }
                        {
                          vehicleInfo.crashed
                            ? <Badge variant="destructive">Crashed the game</Badge>
                            : <></>
                        }
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant={vehicleInfo.crashed ? "destructive" : "default"}
                        title={vehicleInfo.crashed ? "The game crashed the last time this vehicle was spawned" : undefined}
                        onClick={async () => {
                          await spawnVehicle({
                            vehicleId: vehicleInfo.id,
                          });
                        }}
                      >
                        <PlusIcon />
                        {vehicleInfo.crashed ? "Spawn anyway" : "Spawn"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              }
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <CardFooter>
        <Button
          variant="outline"
          className="w-full"
          disabled={spawnedVehiclesCount === 0}
          onClick={async () => {
            await removeSpawnedVehicles({});
          }}
        >
          <Trash2Icon />
          {`Remove spawned vehicles (${spawnedVehiclesCount})`}
        </Button>
      </CardFooter>
    </Card>
  );
}

function SettingsTab() {
  const savedDistance = useVehicleSpawnDistance();

  const [distance, setDistance] = useState(String(savedDistance));

  return (
    <Card className="flex size-full flex-col">
      <CardHeader>
        <CardTitle>Spawn Settings</CardTitle>
        <CardDescription>
          Changes apply to the next vehicle you spawn. Game units: a minifig is about 0.4 tall, so 2 is five minifigs away. Capital ships always spawn at least 80 away.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Label htmlFor="vehicle-spawn-distance">Distance ahead of you</Label>
        <Input
          id="vehicle-spawn-distance"
          type="number"
          min={0}
          max={500}
          step={0.1}
          value={distance}
          onChange={async (event) => {
            setDistance(event.target.value);

            const value = Number(event.target.value);

            if (event.target.value !== "" && Number.isFinite(value) && value >= 0 && value <= 500) {
              await setVehicleSpawnDistance({
                distance: value,
              });
            }
          }}
        />
        <StarshipSettings />
        <Label className="pt-4">Debug: vehicle snapshot</Label>
        <p className="text-sm text-muted-foreground">
          Writes the parts of your character and of each spawned vehicle, and whether each is on, to omp-data/galaxy-unleashed/vehicle-snapshots.log in the game folder.
        </p>
        <div className="flex flex-row gap-2">
          <Button
            variant="outline"
            onClick={async () => {
              await snapshotVehicles({
                note: "before respawn (can't steer)",
              });
            }}
          >
            Snapshot: can't steer
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              await snapshotVehicles({
                note: "after respawn (steers)",
              });
            }}
          >
            Snapshot: steers
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function StarshipSettings() {
  const tuning = useStarshipTuning();

  return (
    <div className="flex flex-col gap-2 pt-4">
      <Label>Starship steering: {tuning.steering.toFixed(2)}x</Label>
      <p className="text-sm text-muted-foreground">
        How fast spawned starships turn. While playing, Page Up turns faster and Page Down slower.
      </p>
      <div className="flex flex-row gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            await setStarshipTuning({ steering: tuning.steering * 0.8 });
          }}
        >
          Slower
        </Button>
        <Button
          variant="outline"
          onClick={async () => {
            await setStarshipTuning({ steering: 1 });
          }}
        >
          Normal
        </Button>
        <Button
          variant="outline"
          onClick={async () => {
            await setStarshipTuning({ steering: tuning.steering * 1.25 });
          }}
        >
          Faster
        </Button>
      </div>
      <Label className="pt-2">Planetary flight (experiment): {tuning.planetaryFlight ? "on" : "off"}</Label>
      <p className="text-sm text-muted-foreground">
        Switches on a "Planetary Flight" setting of the starship drive, which the game's ships have off.
      </p>
      <Button
        variant="outline"
        onClick={async () => {
          await setStarshipTuning({ planetaryFlight: !tuning.planetaryFlight });
        }}
      >
        {tuning.planetaryFlight ? "Turn off" : "Turn on"}
      </Button>
    </div>
  );
}

function RouteComponent() {
  return (
    <Tabs
      className="flex size-full flex-col"
      defaultValue="spawn"
    >
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="spawn">Spawn</TabsTrigger>
        <TabsTrigger value="settings">Settings</TabsTrigger>
      </TabsList>
      <TabsContent className="grow overflow-hidden" value="spawn">
        <SpawnTab />
      </TabsContent>
      <TabsContent className="grow overflow-hidden" value="settings">
        <SettingsTab />
      </TabsContent>
    </Tabs>
  );
}
