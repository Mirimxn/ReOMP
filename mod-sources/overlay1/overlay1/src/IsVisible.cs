namespace OMP.LSWTSS;

public partial class Overlay1
{
    /// <summary>Draws the page even while it isn't active (Galaxy Unleashed's menus). The page is always drawn while it is
    /// <see cref="IsActive"/>, so overlay mods made for OMP, which only switch IsActive (TSS Emotes), show when open.
    /// A field, as in 0.1.0: mods built against it (Galaxy Unleashed 0.2.15) set it directly.</summary>
    public bool IsVisible;
}
