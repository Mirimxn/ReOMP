# Overlay1

Hosts an off-screen Chromium view over the game. Depend on `overlay1` and reference `omp-lswtss-overlay1` to create an `Overlay1` instance and load a page into its browser.


`IsVisible` (true by default) decides whether the page is drawn; `IsActive` decides whether it takes the keyboard and mouse. Overlays made for OMP never set `IsVisible`, so it must start on (0.1.1; in 0.1.0 it started off and such overlays, like TSS Emotes, took the input while open but drew nothing).
