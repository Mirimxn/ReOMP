# Galaxy Unleashed

The inherited in-game overlay and gameplay tools. Its manifest registers the runtime scripting module, which loads the bundled overlay page.

## Vehicles

The menu (F1) has a Vehicles page: every row of the game's Vehicles roster, custom vehicles included, with a Spawn button that places a copy of the vehicle's prefab next to the player (60 m away for a capital ship). "Remove spawned vehicles" deletes them.

The roster's VehicleClass only says Regular, Capital or Micro. Whether a vehicle is a starship is in its prefab: a `SpaceDrive` component. A spawned vehicle's kind is kept in `omp-data/galaxy-unleashed/vehicle-kinds.json` in the game folder, keyed by prefab path, and the page then shows it as Ground or Space.
