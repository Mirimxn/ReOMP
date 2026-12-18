# Galaxy Unleashed

The inherited in-game overlay and gameplay tools. Its manifest registers the runtime scripting module, which loads the bundled overlay page.

## Vehicles

The menu (F1) has a Vehicles page: every row of the game's Vehicles roster, custom vehicles included, with a Spawn button that places a copy of the vehicle's prefab 2 game units in front of the player (five minifigs: a minifig is about 0.4 tall; 80 for a capital ship) at their height, in the direction the camera looks (camera → player, flat; the direction they last walked when the camera can't be read), turned to face that way. Starships spawned on a planet can only speed up and brake. "Remove spawned vehicles" deletes them.

The roster's VehicleClass only says Regular, Capital or Micro. Whether a vehicle is a starship is in its prefab: a `SpaceDrive` component. A spawned vehicle's kind is kept in `omp-data/galaxy-unleashed/vehicle-kinds.json` in the game folder, keyed by prefab path, and the page then shows it as Ground or Space.
