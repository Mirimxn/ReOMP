# Galaxy Unleashed

The inherited in-game overlay and gameplay tools. Its manifest registers the runtime scripting module, which loads the bundled overlay page.

## Vehicles

The menu (F1) has a Vehicles page: every row of the game's Vehicles roster, custom vehicles included, with a Spawn button that places a copy of the vehicle's prefab in front of the player, along the direction they last moved, turned to face that way (80 m away for a capital ship). Starships spawned on a planet can only speed up and brake. "Remove spawned vehicles" deletes them.

The roster's VehicleClass only says Regular, Capital or Micro. Whether a vehicle is a starship is in its prefab: a `SpaceDrive` component. A spawned vehicle's kind is kept in `omp-data/galaxy-unleashed/vehicle-kinds.json` in the game folder, keyed by prefab path, and the page then shows it as Ground or Space.
