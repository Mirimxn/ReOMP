namespace OMP.LSWTSS;

public partial class Overlay1
{
    bool? _isVisible;

    /// <summary>Whether the page is drawn over the game. A mod that sets it decides; for one that never does (overlay mods
    /// made for OMP, such as TSS Emotes, which only switch <see cref="IsActive"/>), the page is drawn while it is active.
    /// Drawing every overlay from the start, as 0.1.1 did, crashed the game while a level loaded.</summary>
    public bool IsVisible
    {
        get => _isVisible ?? IsActive;
        set => _isVisible = value;
    }
}
