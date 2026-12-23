# Overlay1

Hosts an off-screen Chromium view over the game. Depend on `overlay1` and reference `omp-lswtss-overlay1` to create an `Overlay1` instance and load a page into its browser.


`IsVisible` decides whether the page is drawn; `IsActive` decides whether it takes the keyboard and mouse. A mod that never sets `IsVisible` (overlays made for OMP, like TSS Emotes) has its page drawn while it is active (0.1.2). In 0.1.0 such overlays took the input but were never drawn; 0.1.1 drew every overlay from the start, which crashed the game while a level loaded.
