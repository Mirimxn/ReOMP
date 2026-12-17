using System;
using System.Collections.Concurrent;

namespace OMP.LSWTSS;

public partial class GalaxyUnleashed
{
    // overlay requests that touch the game, run on the game thread by Update
    readonly ConcurrentQueue<Action> _gameThreadActions = new();

    void RunGameThreadActions()
    {
        while (_gameThreadActions.TryDequeue(out var action))
        {
            try
            {
                action();
            }
            catch (Exception e)
            {
                Console.WriteLine(e);
            }
        }
    }
}
