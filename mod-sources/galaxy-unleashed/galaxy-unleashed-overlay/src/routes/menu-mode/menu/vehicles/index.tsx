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
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@/components/ui/table";
import {
  getVehicleClassName,
  removeSpawnedVehicles,
  spawnVehicle,
  useSpawnedVehiclesCount,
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

function RouteComponent() {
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
          A vehicle appears about five minifigs in front of you, where the camera looks, at your height. Ground or Space shows once a vehicle has been spawned. Starships only steer in space: on a planet they can just speed up and brake.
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
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        onClick={async () => {
                          await spawnVehicle({
                            vehicleId: vehicleInfo.id,
                          });
                        }}
                      >
                        <PlusIcon />
                        Spawn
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
