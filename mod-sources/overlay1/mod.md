# Overlay1

Hosts an off-screen Chromium view over the game. Depend on `overlay1` and reference `omp-lswtss-overlay1` to create an `Overlay1` instance and load a page into its browser.


The page is drawn while `IsVisible` (a field, set by the mod) or `IsActive` is true; `IsActive` also decides whether it takes the keyboard and mouse. Overlays made for OMP only switch `IsActive` (TSS Emotes), so they show while open (0.1.3). 0.1.2 made `IsVisible` a property, which broke Galaxy Unleashed builds that set the field (their F1 menu stopped showing).
