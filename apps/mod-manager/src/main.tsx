import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

// Tauri's global API (app.withGlobalTauri). The backend owns all file work.
type Unlisten = () => void;
declare global {
  interface Window {
    __TAURI__: {
      core: {
        invoke<T>(command: string, args?: Record<string, unknown> | ArrayBuffer, options?: { headers: Record<string, string> }): Promise<T>;
      };
      event: { listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<Unlisten> };
    };
  }
}
const invoke = <T,>(command: string, args?: Record<string, unknown>) => window.__TAURI__.core.invoke<T>(command, args);
const listen = <T,>(event: string, handler: (payload: T) => void) =>
  window.__TAURI__.event.listen<T>(event, (e) => handler(e.payload));

type VersionView = { version: string; files: string[]; conflict: boolean };
type ModView = {
  id: string;
  name: string;
  description: string | null;
  versions: VersionView[];
  enabled: boolean;
  pinned: string | null;
  selected: string | null;
  deployed: string | null;
  chosenOver: string[];
  shares: { other: string; files: { path: string; used: string | null }[] }[];
  problems: string[];
};
type TargetView = {
  kind: "steam" | "epic";
  label: string;
  path: string | null;
  enabled: boolean;
  installed: boolean;
  installedMods: string[];
};
type DeployStatus =
  | { state: "idle" }
  | { state: "working" }
  | { state: "waiting"; games: string[] }
  | { state: "blocked"; reasons: string[] }
  | { state: "failed"; title: string; details: string[] };
type LibraryView = {
  targets: TargetView[];
  legacy: LegacyView[];
  deploy: DeployStatus;
  ompVersion: string | null;
  libraryDir: string | null;
  libraryError: string | null;
  watcherError: string | null;
  mods: ModView[];
  invalid: { file: string; reason: string }[];
};
type Outcome = {
  ok: boolean;
  title: string;
  details: string[];
  offer?: string;
  choices?: { a: string; b: string; paths: string[] }[];
  retryEnable?: string;
  autoVersion?: string[];
};
type LegacyView = { id: string; name: string; folder: string };

/// Lets the player use all of one mod's files where two mods replace the same
/// ones, or pick a mod for each file.
function FilePicker({
  a,
  b,
  paths,
  current,
  startOpen,
  onOutcome,
}: {
  a: string;
  b: string;
  paths: string[];
  current: Record<string, string | null>;
  startOpen: boolean;
  onOutcome: (o: Outcome) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [picks, setPicks] = useState<Record<string, string>>(() =>
    Object.fromEntries(paths.flatMap((p) => (current[p] ? [[p, current[p] as string]] : []))),
  );
  const [busy, setBusy] = useState(false);
  const run = (call: Promise<Outcome>) => {
    setBusy(true);
    call.then(onOutcome).finally(() => setBusy(false));
  };
  const useAll = (winner: string, loser: string) => run(invoke<Outcome>("set_file_winner", { winner, loser, paths }));
  const complete = paths.every((p) => picks[p]);
  const apply = () => {
    const winners = new Set(paths.map((p) => picks[p]));
    if (winners.size === 1) {
      const winner = picks[paths[0]];
      useAll(winner, winner === a ? b : a);
    } else {
      run(invoke<Outcome>("set_file_choices", { choices: paths.map((p) => [p, picks[p]]) }));
    }
  };
  const fill = (id: string) => setPicks(Object.fromEntries(paths.map((p) => [p, id])));
  return (
    <div className="file-picker">
      <div className="choices">
        <button disabled={busy} onClick={() => useAll(a, b)}>
          Use all of {a}'s files
        </button>
        <button disabled={busy} onClick={() => useAll(b, a)}>
          Use all of {b}'s files
        </button>
        <button className="link" onClick={() => setOpen(!open)}>
          {open ? "Hide the file list" : `Choose file by file (${paths.length})`}
        </button>
      </div>
      {open && (
        <>
          <table>
            <tbody>
              {paths.map((p) => (
                <tr key={p}>
                  <td className="path">{p}</td>
                  {[a, b].map((id) => (
                    <td key={id}>
                      <button className={picks[p] === id ? "picked" : ""} onClick={() => setPicks({ ...picks, [p]: id })}>
                        {id}
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="choices">
            <button className="link" onClick={() => fill(a)}>
              Pick {a} for every file
            </button>
            <button className="link" onClick={() => fill(b)}>
              Pick {b} for every file
            </button>
            <button disabled={busy || !complete} onClick={apply}>
              {complete ? "Use these choices" : "Pick a mod for each file"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ShareLine({ mod, share, onOutcome }: { mod: ModView; share: ModView["shares"][number]; onOutcome: (o: Outcome) => void }) {
  const [changing, setChanging] = useState(false);
  const mine = share.files.filter((f) => f.used === mod.id).length;
  const theirs = share.files.filter((f) => f.used === share.other).length;
  if (mine + theirs < share.files.length) {
    // Still undecided (e.g. an update added a file the other mod replaces too).
    // The problem line explains it; offer the choice for the open files.
    const open = share.files.filter((f) => f.used === null).map((f) => f.path);
    return <FilePicker a={mod.id} b={share.other} paths={open} current={{}} startOpen={false} onOutcome={onOutcome} />;
  }
  const paths = share.files.map((f) => f.path);
  const summary =
    theirs === 0
      ? `Its files are used instead of ${share.other}'s for the ${mine === 1 ? "file" : `${mine} files`} both replace.`
      : mine === 0
        ? `${share.other}'s files are used instead of its own for the ${theirs === 1 ? "file" : `${theirs} files`} both replace.`
        : `Shares ${share.files.length} files with ${share.other}: its own copy is used for ${mine}, ${share.other}'s for ${theirs}.`;
  return (
    <>
      <p className="mod-description">
        {summary}{" "}
        <button className="link" onClick={() => setChanging(!changing)}>
          {changing ? "Cancel" : "Change"}
        </button>{" "}
        <button
          className="link"
          onClick={() => invoke<Outcome>("clear_file_winner", { a: mod.id, b: share.other, paths }).then(onOutcome)}
        >
          Undo
        </button>
      </p>
      {changing && (
        <FilePicker
          a={mod.id}
          b={share.other}
          paths={paths}
          current={Object.fromEntries(share.files.map((f) => [f.path, f.used]))}
          startOpen={mine > 0 && theirs > 0}
          onOutcome={(o) => {
            setChanging(false);
            onOutcome(o);
          }}
        />
      )}
    </>
  );
}

function ModRow({ mod, onOutcome }: { mod: ModView; onOutcome: (o: Outcome) => void }) {
  const newest = mod.versions[0]?.version;
  const [confirming, setConfirming] = useState(false);
  const shown = mod.pinned ?? newest;
  return (
    <li className={`mod${mod.problems.length ? " has-problems" : ""}`}>
      <label className="toggle">
        <input
          type="checkbox"
          checked={mod.enabled}
          onChange={(e) => invoke<Outcome>("set_enabled", { id: mod.id, enabled: e.target.checked }).then(onOutcome)}
        />
        <span className="mod-name">{mod.name}</span>
      </label>
      <span className="mod-id">{mod.id}</span>
      {mod.versions.length > 0 && (
        <select
          aria-label={`Version of ${mod.name}`}
          value={mod.pinned ?? ""}
          onChange={(e) =>
            invoke<Outcome>("set_pinned_version", { id: mod.id, version: e.target.value || null }).then(onOutcome)
          }
        >
          <option value="">Newest ({newest})</option>
          {mod.pinned && !mod.versions.some((v) => v.version === mod.pinned) && (
            <option value={mod.pinned}>{mod.pinned} (missing)</option>
          )}
          {mod.versions.map((v) => (
            <option key={v.version} value={v.version}>
              {v.version}
              {v.conflict ? " (conflict)" : ""}
            </option>
          ))}
        </select>
      )}
      {mod.versions.length > 0 && (
        <button
          className="remove"
          title="Delete this version's ZIP from the library"
          onBlur={() => setConfirming(false)}
          onClick={() => {
            if (!confirming) {
              setConfirming(true);
              return;
            }
            setConfirming(false);
            invoke<Outcome>("remove_version", { id: mod.id, version: shown }).then(onOutcome);
          }}
        >
          {confirming ? `Delete ${shown}?` : `Remove ${shown}`}
        </button>
      )}
      {mod.description && <p className="mod-description">{mod.description}</p>}
      {mod.deployed && mod.deployed !== mod.selected && (
        <p className="mod-description">
          In the game: {mod.deployed}
          {mod.selected ? ` (switching to ${mod.selected})` : mod.enabled ? "" : " (being removed)"}
        </p>
      )}
      {mod.shares.map((share) => (
        <ShareLine key={share.other} mod={mod} share={share} onOutcome={onOutcome} />
      ))}
      {mod.problems.map((p) => (
        <p key={p} className="problem">
          {p}
        </p>
      ))}
    </li>
  );
}

function DeployBanner({ status, onRetry }: { status: DeployStatus; onRetry: () => void }) {
  switch (status.state) {
    case "idle":
      return null;
    case "working":
      return <div className="banner info">Updating the game files…</div>;
    case "waiting":
      return (
        <div className="banner info">
          <strong>Waiting for the game to close.</strong> Changes are applied when {status.games.join(" and ")} closes.
        </div>
      );
    case "blocked":
      return (
        <div className="banner error">
          <strong>The game can't be updated yet:</strong>
          <ul>
            {status.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      );
    case "failed":
      return (
        <div className="banner error">
          <strong>{status.title}</strong>
          <ul>
            {status.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          <button onClick={onRetry}>Retry</button>
          {status.details.some((d) => d.includes("changed outside the Mod Manager")) && (
            <>
              {" "}
              <button onClick={() => invoke("use_manager_copies").then(onRetry)}>Use the Mod Manager's copy</button>
              <p className="hint">
                Your edited files are kept in the game folder under .reomp-edited, and the files from your mods are put back.
              </p>
            </>
          )}
        </div>
      );
  }
}

function TargetRow({ target, onOutcome }: { target: TargetView; onOutcome: (o: Outcome) => void }) {
  return (
    <li className="target">
      <label className="toggle">
        <input
          type="checkbox"
          checked={target.enabled}
          onChange={(e) =>
            invoke<Outcome>("set_target_enabled", { kind: target.kind, enabled: e.target.checked }).then(onOutcome)
          }
        />
        <span className="mod-name">{target.label}</span>
      </label>
      <span className="target-state">
        {target.installed ? `Installed · ${target.installedMods.length} mod${target.installedMods.length === 1 ? "" : "s"}` : "Not installed"}
      </span>
      <button onClick={() => invoke<Outcome>("pick_game_folder", { kind: target.kind }).then(onOutcome)}>
        {target.path ? "Change folder…" : "Choose folder…"}
      </button>
      <p className="mod-description">
        {target.path ? <code>{target.path}</code> : "Game folder not found. Choose it to install OMP and mods."}
      </p>
    </li>
  );
}

type AssetItem = { path: string; source: number; sourceName: string; size: number };
type AssetListing = { folders: string[]; files: AssetItem[]; more: boolean };
type AssetSummary = { gameDir: string; archives: [string, number][]; archiveErrors: string[]; loose: number; total: number };

const formatSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const itemKey = (i: AssetItem) => `${i.source}:${i.path}`;

type DraftFile = { gamePath: string; file: string };
type Draft = { name: string; version: string; description: string; files: DraftFile[] };
const emptyDraft: Draft = { name: "", version: "1.0.0", description: "", files: [] };

function DraftPanel({
  draft,
  setDraft,
  onOutcome,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  onOutcome: (o: Outcome) => void;
}) {
  const [building, setBuilding] = useState(false);
  const build = (toLibrary: boolean) => {
    setBuilding(true);
    invoke<Outcome>("draft_build", { draft, toLibrary })
      .then(onOutcome)
      .finally(() => setBuilding(false));
  };
  return (
    <div className="draft">
      <h3>New replacement mod</h3>
      <div className="draft-fields">
        <label>
          Name
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Red clone troopers" />
        </label>
        <label>
          Version
          <input value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })} />
        </label>
        <label className="wide">
          Description (optional)
          <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        </label>
      </div>
      <ul className="assets">
        {draft.files.map((f) => (
          <li key={f.gamePath} className="asset">
            <span className="asset-path">{f.gamePath}</span>
            <span className="asset-source" title={f.file}>
              ← {f.file.split(/[\\/]/).pop()}
            </span>
            <button className="link" onClick={() => setDraft({ ...draft, files: draft.files.filter((x) => x !== f) })}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">
        Use <em>Replace…</em> on a game file to add it. The mod needs OMP's asset-replacement mod. When it's turned off, the game's own files
        come back.
      </p>
      <div className="toolbar">
        <button disabled={building || draft.files.length === 0} onClick={() => build(true)}>
          Add to library
        </button>
        <button disabled={building || draft.files.length === 0} onClick={() => build(false)}>
          Export ZIP…
        </button>
        <button disabled={building} onClick={() => setDraft(emptyDraft)}>
          Discard
        </button>
      </div>
    </div>
  );
}

/// Sends a message to the character maker page, if the Characters tab shows it.
function toCharacterMaker(message: object) {
  document.querySelector<HTMLIFrameElement>("iframe.character-maker, iframe.tool-page")?.contentWindow?.postMessage(message, "*");
}

/// The character maker (tools/minifig-viewer, built into public/character-maker.html).
/// It reads the game through the same index as the Game files tab, so that is opened
/// first, and its finished mods go through the normal import.
/// What the character maker needs to export a background character for one area (NPC editor stage 2).
type NpcEdit = {
  prefab: string;
  /// prefabs to open instead when the first shows no parts
  alternates: string[];
  /// a puzzle character: the character maker opens it from its scene and its export changes that scene
  builtIn: boolean;
  scene: string;
  area: string;
  uid: number;
  alias: string;
  closeUpHandle: string;
  /// bytes before the handle in closeUpHandle (4: a population entry's UID; 0: a placed character)
  prefix: number;
  palette: string | null;
  /// its far-away figure, shown in the corners of the character maker
  far: { head: string | null; body: string | null; atlas: string; cell: number } | null;
};

function Characters({ targets, npc, onLeaveNpc }: { targets: TargetView[]; npc: NpcEdit | null; onLeaveNpc: () => void }) {
  const available = targets.filter((t) => t.path);
  const [kind, setKind] = useState(available[0]?.kind ?? "steam");
  const [opened, setOpened] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = (k: string) => {
    setOpening(true);
    setError(null);
    setOpened(null);
    invoke<AssetSummary>("assets_open", { kind: k })
      .then(() => setOpened(`${k}-${Date.now()}`))
      .catch((e) => setError(String(e)))
      .finally(() => setOpening(false));
  };
  // Ctrl+Z / Ctrl+Y while the keyboard is on the window around the page (e.g. after clicking the tab)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const k = e.key.toLowerCase();
      const type = k === "z" && !e.shiftKey ? "reomp-undo" : k === "y" || (k === "z" && e.shiftKey) ? "reomp-redo" : null;
      if (!type) return;
      e.preventDefault();
      toCharacterMaker({ type });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (available.length > 0) open(kind);
    // Open once when the tab is first shown; the button reopens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (available.length === 0) {
    return (
      <section>
        <h2>Character maker</h2>
        <p className="hint">Choose your game folder in the Mods tab first. The character maker reads the characters, models and textures from it.</p>
      </section>
    );
  }
  return (
    <section className="characters">
      <div className="asset-bar">
        {available.length > 1 && (
          <select value={kind} onChange={(e) => setKind(e.target.value as TargetView["kind"])} aria-label="Game">
            {available.map((t) => (
              <option key={t.kind} value={t.kind}>
                {t.label}
              </option>
            ))}
          </select>
        )}
        <button disabled={opening} onClick={() => open(kind)}>
          {opening ? "Reading the game files…" : "Reload game files"}
        </button>
        <span className="hint">Drop textures or models onto the page. Dropped onto a part of the body, they go to that part.</span>
      </div>
      {npc && (
        <p className="hint npc-banner">
          Editing <b>{npc.alias}</b> for {npc.area}: the export changes this background character in that area only.{" "}
          <button onClick={onLeaveNpc}>Edit other characters instead</button>
        </p>
      )}
      {error && <p className="problem">{error}</p>}
      {opened && (
        <div className="maker-wrap">
          <iframe
            key={`${opened}-${npc ? npc.scene + npc.uid : ""}`}
            className="character-maker"
            src={npc ? `character-maker.html#npc=${encodeURIComponent(JSON.stringify(npc))}` : "character-maker.html"}
            title="Character maker"
          />
          {npc?.far && (
            <div className="far-corner" title="Far away, from the front and from behind (the game's far-away figure)">
              <FarView {...npc.far} turn={30} />
              <FarView {...npc.far} turn={210} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

type NpcArea = { path: string; name: string };
type NpcView = {
  uid: number;
  standing: boolean;
  placed: boolean;
  prefix: number;
  modded: boolean;
  scene: string;
  closeUpHandle: string;
  /// a quest or puzzle character the scene builds in: its close up can be looked at, not exported for this area
  builtIn: boolean;
  alternates: string[];
  alias: string | null;
  lightweight: string | null;
  head: string | null;
  body: string | null;
  palette: string | null;
  atlases: [string, number][];
};

const fileName = (p: string | null) => (p ? p.split("/").pop()!.replace(/\.prefab(_baked)?$/i, "") : "—");

/// The far-away look: the agent type's cell of the atlas picture, drawn from the game's texture.
function AtlasCell({ atlas, cell }: { atlas: string; cell: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setProblem(null);
    invoke<ArrayBuffer>("npc_cell", { atlas, cell })
      .then((rgba) => {
        const canvas = ref.current;
        if (!live || !canvas) return;
        const image = new ImageData(new Uint8ClampedArray(rgba), 128, 128);
        canvas.getContext("2d")!.putImageData(image, 0, 0);
      })
      .catch((e) => live && setProblem(String(e)));
    return () => {
      live = false;
    };
  }, [atlas, cell]);
  // the reason shows under the cell, so a picture the manager cannot read is told apart from a grey one
  const picture = fileName(atlas).replace(/_dx11\.texture$/i, "");
  return (
    <figure className="atlas-cell" title={problem ?? `${picture}, cell ${cell}`}>
      <canvas ref={ref} width={128} height={128} />
      <figcaption>
        {picture} #{cell}
        {problem && <span className="atlas-problem">{problem}</span>}
      </figcaption>
    </figure>
  );
}

/// A far-away ("bulk") model: positions (half floats), the atlas UV (the last pair of variable 5) and triangles.
type BulkModel = { pos: Float32Array; uv: Float32Array; idx: Uint16Array };

function half(h: number) {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 31;
  const f = h & 1023;
  return e === 0 ? s * f * 2 ** -24 : e === 31 ? s * Infinity : s * (1 + f / 1024) * 2 ** (e - 15);
}

/// Reads a bulk `.model`: vertex lists ("DXTV" with a big-endian count before and a list of (variable, type,
/// offset) after), then a big-endian index count, the value 2, and 16-bit indices.
function readBulkModel(bytes: ArrayBuffer): BulkModel {
  const d = new Uint8Array(bytes);
  const v = new DataView(bytes);
  const size: Record<number, number> = { 2: 8, 5: 4, 6: 8, 8: 4, 9: 4 };
  let p = 0;
  let count = 0;
  let pos: Float32Array | null = null;
  let uv: Float32Array | null = null;
  for (;;) {
    let i = -1;
    for (let k = p; k < d.length - 4; k++) if (d[k] === 0x44 && d[k + 1] === 0x58 && d[k + 2] === 0x54 && d[k + 3] === 0x56) { i = k; break; }
    if (i < 0) break;
    const n = v.getUint32(i - 4);
    const nd = v.getUint32(i + 8);
    const defs: [number, number, number][] = [];
    for (let k = 0; k < nd; k++) defs.push([d[i + 12 + 3 * k], d[i + 13 + 3 * k], d[i + 14 + 3 * k]]);
    const stride = Math.max(...defs.map(([, t, o]) => o + (size[t] ?? 4)));
    const start = i + 12 + 3 * nd + 6;
    count = n;
    for (const [vr, t, o] of defs) {
      if (vr === 0) {
        pos = new Float32Array(n * 3);
        for (let j = 0; j < n; j++) for (let c = 0; c < 3; c++) pos[j * 3 + c] = half(v.getUint16(start + j * stride + o + 2 * c, true));
      }
      if (vr === 5) {
        // the atlas UV: the only pair (half2), or the second pair (half4)
        const at = t === 6 ? 4 : 0;
        uv = new Float32Array(n * 2);
        for (let j = 0; j < n; j++) for (let c = 0; c < 2; c++) uv[j * 2 + c] = half(v.getUint16(start + j * stride + o + at + 2 * c, true));
      }
    }
    p = start + n * stride;
  }
  if (!pos || !uv) throw new Error("not a far-away model");
  for (let q = p; q < d.length - 8; q++) {
    const n = v.getUint32(q);
    if (v.getUint32(q + 4) !== 2 || n < 3 || n % 3 !== 0 || q + 8 + 2 * n > d.length) continue;
    const idx = new Uint16Array(n);
    let ok = true;
    for (let k = 0; k < n && ok; k++) {
      idx[k] = v.getUint16(q + 8 + 2 * k, true);
      ok = idx[k] < count;
    }
    if (ok) return { pos, uv, idx };
  }
  throw new Error("the far-away model has no triangles");
}

const latin1 = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (c) => String.fromCharCode(c)).join("");

/// The model a far-away prefab draws: a body's standing frame, or a head's own model.
async function bulkModelOf(prefab: string): Promise<BulkModel> {
  const text = latin1(await invoke<ArrayBuffer>("npc_file", { path: prefab }));
  const all = [...text.matchAll(/chars\/population\/bulk\/[a-z0-9_\/]+\.model/gi)].map((m) => m[0].toLowerCase());
  const model = all.find((m) => /idleframes\/stand_[a-z]+\.model$/.test(m)) ?? all.find((m) => !/_lod\d/.test(m));
  if (!model) throw new Error("no model in " + prefab);
  return readBulkModel(await invoke<ArrayBuffer>("npc_file", { path: model.replace(/\.model$/, "_dx11.model") }));
}

/// Small front and rear views of the far-away figure, turned 30° about the vertical axis: body and head models
/// textured with the cell, drawn in software.
function FarPreview(props: { head: string | null; body: string | null; atlas: string; cell: number }) {
  return (
    <div className="far-views">
      <FarView {...props} turn={30} />
      <FarView {...props} turn={210} />
    </div>
  );
}

function FarView({ head, body, atlas, cell, turn }: { head: string | null; body: string | null; atlas: string; cell: number; turn: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      if (!body) return;
      const [b, h, tex] = await Promise.all([
        bulkModelOf(body),
        head ? bulkModelOf(head).catch(() => null) : Promise.resolve(null),
        // without its picture the figure is still drawn, in plain grey
        invoke<ArrayBuffer>("npc_cell", { atlas, cell })
          .then((x) => new Uint8Array(x))
          .catch((e) => {
            if (live) setProblem("Far-away picture: " + String(e));
            return null;
          }),
      ]);
      const canvas = ref.current;
      if (!live || !canvas) return;
      const W = canvas.width;
      const H = canvas.height;
      const img = new ImageData(W, H);
      const z = new Float32Array(W * H).fill(-1e9);
      const scale = H / 0.48;
      const a = (turn * Math.PI) / 180;
      const [cs, sn] = [Math.cos(a), Math.sin(a)];
      const draw = (m: BulkModel, lift: number) => {
        // seen from the front (-z) with the figure turned about the vertical axis
        const X = (j: number) => W / 2 - (m.pos[j * 3] * cs + m.pos[j * 3 + 2] * sn) * scale;
        const Y = (j: number) => H * 0.98 - (m.pos[j * 3 + 1] + lift) * scale;
        const Z = (j: number) => -(m.pos[j * 3 + 2] * cs - m.pos[j * 3] * sn);
        for (let t = 0; t < m.idx.length; t += 3) {
          const [a, bb, c] = [m.idx[t], m.idx[t + 1], m.idx[t + 2]];
          const xs = [X(a), X(bb), X(c)];
          const ys = [Y(a), Y(bb), Y(c)];
          const den = (ys[1] - ys[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (ys[0] - ys[2]);
          if (Math.abs(den) < 1e-9) continue;
          const x0 = Math.max(0, Math.floor(Math.min(...xs)));
          const x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
          const y0 = Math.max(0, Math.floor(Math.min(...ys)));
          const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
          for (let py = y0; py <= y1; py++)
            for (let px = x0; px <= x1; px++) {
              const l0 = ((ys[1] - ys[2]) * (px - xs[2]) + (xs[2] - xs[1]) * (py - ys[2])) / den;
              const l1 = ((ys[2] - ys[0]) * (px - xs[2]) + (xs[0] - xs[2]) * (py - ys[2])) / den;
              const l2 = 1 - l0 - l1;
              if (l0 < 0 || l1 < 0 || l2 < 0) continue;
              const zv = l0 * Z(a) + l1 * Z(bb) + l2 * Z(c);
              if (zv < z[py * W + px]) continue;
              z[py * W + px] = zv;
              const u = l0 * m.uv[a * 2] + l1 * m.uv[bb * 2] + l2 * m.uv[c * 2];
              const vv = l0 * m.uv[a * 2 + 1] + l1 * m.uv[bb * 2 + 1] + l2 * m.uv[c * 2 + 1];
              const tx = Math.min(127, Math.max(0, Math.floor(u * 128)));
              const ty = Math.min(127, Math.max(0, Math.floor(vv * 128)));
              const s = (ty * 128 + tx) * 4;
              const o = (py * W + px) * 4;
              img.data[o] = tex ? tex[s] : 176;
              img.data[o + 1] = tex ? tex[s + 1] : 176;
              img.data[o + 2] = tex ? tex[s + 2] : 176;
              img.data[o + 3] = 255;
            }
        }
      };
      draw(b, 0);
      // a head model's origin is its neck: it goes on the body's top (taken from its middle, so raised arms
      // don't count) for minifigs, small figures and droids alike; long hair hangs below the origin
      if (h) {
        let half = 0;
        for (let j = 0; j < b.pos.length; j += 3) half = Math.max(half, Math.abs(b.pos[j]));
        let top = -Infinity;
        for (let j = 0; j < b.pos.length; j += 3) if (Math.abs(b.pos[j]) <= half * 0.5) top = Math.max(top, b.pos[j + 1]);
        draw(h, top);
      }
      canvas.getContext("2d")!.putImageData(img, 0, 0);
    })().catch((e) => live && setProblem(String(e)));
    return () => {
      live = false;
    };
  }, [head, body, atlas, cell, turn]);
  return (
    <canvas
      data-problem={problem ? "1" : undefined}
      ref={ref}
      className="far-preview"
      width={96}
      height={144}
      title={problem ?? (turn < 180 ? "Far away, from the front" : "Far away, from behind")}
    />
  );
}

/// Pick another cell of the same atlas picture, and/or paint your own 128 x 128 picture into the cell; the
/// result is a mod added to the library.
function FarLookEditor({ npc, area, onClose }: { npc: NpcView; area: string; onClose: () => void }) {
  const [atlas, current] = npc.atlases[0];
  const [cell, setCell] = useState(current);
  const [image, setImage] = useState<Uint8Array | null>(null);
  const [modId, setModId] = useState(
    `${(npc.alias ?? "npc").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-far`.replace(/^-+/, ""),
  );
  const [note, setNote] = useState<string | null>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  // the picture's size: cells are always 128 pixels, so a 512-wide picture has 4 columns
  const [size, setSize] = useState<[number, number]>([1024, 1280]);
  useEffect(() => {
    invoke<ArrayBuffer>("npc_atlas", { atlas })
      .then((bytes) => {
        const canvas = ref.current;
        if (!canvas) return;
        const head = new DataView(bytes);
        const [w, h] = [head.getUint32(0, true), head.getUint32(4, true)];
        canvas.width = w;
        canvas.height = h;
        setSize([w, h]);
        canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(bytes, 8), w, h), 0, 0);
      })
      .catch((e) => setNote(String(e)));
  }, [atlas]);
  const pick = (e: { currentTarget: HTMLCanvasElement; clientX: number; clientY: number }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const [cols, rows] = [size[0] / 128, size[1] / 128];
    const x = Math.floor(((e.clientX - r.left) / r.width) * cols);
    const y = Math.floor(((e.clientY - r.top) / r.height) * rows);
    setCell(Math.max(0, Math.min(cols * rows - 1, y * cols + x)));
  };
  const load = async (f: File) => {
    const bitmap = await createImageBitmap(f);
    if (bitmap.width !== 128 || bitmap.height !== 128) {
      setNote(`The picture must be 128 x 128 pixels, the size of a cell (this one is ${bitmap.width} x ${bitmap.height}).`);
      return;
    }
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    setImage(new Uint8Array(g.getImageData(0, 0, 128, 128).data.buffer));
    setNote(null);
  };
  const save = async () => {
    try {
      const zip = await invoke<ArrayBuffer>("npc_far_mod", {
        look: {
          modId,
          name: "",
          area,
          character: npc.alias ?? "character",
          palette: npc.palette ?? "",
          atlas,
          currentCell: current,
          cell,
          image: image ? Array.from(image) : null,
        },
      });
      const o = await window.__TAURI__.core.invoke<{ ok: boolean; title?: string; details?: string[] }>("package_bytes", zip, {
        headers: { "file-name": `${modId}.zip`, "to-library": "1" },
      });
      setNote(o.ok ? `Added ${modId} to your mods. Enable it in the Mods tab.` : (o.title ?? "Couldn't add the mod"));
    } catch (e) {
      setNote(String(e));
    }
  };
  // to paint outside: the chosen cell as a 128 x 128 PNG, and a UV template of the far-away head and body
  const savePng = async (c: HTMLCanvasElement, name: string) => {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
    if (!blob) return setNote("Couldn't make the picture.");
    const o = await window.__TAURI__.core.invoke<{ ok: boolean; title?: string; details?: string[] }>(
      "save_bytes",
      await blob.arrayBuffer(),
      { headers: { "file-name": name } },
    );
    setNote(o.ok ? (o.details ?? []).join(" ") || null : (o.title ?? "Couldn't save the picture"));
  };
  const stem = fileName(atlas).replace(/(_dx11)?\.texture$/i, "");
  const downloadCell = async () => {
    try {
      const rgba = new Uint8ClampedArray(await invoke<ArrayBuffer>("npc_cell", { atlas, cell }));
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      c.getContext("2d")!.putImageData(new ImageData(rgba, 128, 128), 0, 0);
      await savePng(c, `${stem}_cell${cell}.png`);
    } catch (e) {
      setNote(String(e));
    }
  };
  const downloadTemplate = async () => {
    try {
      // 4 times the cell's size so the lines stay readable; scale it to 128 x 128 over the picture
      const S = 512;
      const c = document.createElement("canvas");
      c.width = c.height = S;
      const g = c.getContext("2d")!;
      g.lineWidth = 1;
      const parts: [string | null, string][] = [
        [npc.body, "rgba(255,255,255,0.9)"],
        [npc.head, "rgba(255,200,0,0.9)"],
      ];
      let drawn = 0;
      for (const [prefab, colour] of parts) {
        if (!prefab) continue;
        const m = await bulkModelOf(prefab);
        g.strokeStyle = colour;
        g.beginPath();
        for (let t = 0; t + 2 < m.idx.length; t += 3) {
          const v = [m.idx[t], m.idx[t + 1], m.idx[t + 2]].map((i) => [m.uv[i * 2] * S, m.uv[i * 2 + 1] * S]);
          g.moveTo(v[0][0], v[0][1]);
          g.lineTo(v[1][0], v[1][1]);
          g.lineTo(v[2][0], v[2][1]);
          g.closePath();
        }
        g.stroke();
        drawn++;
      }
      if (!drawn) return setNote("This character has no far-away models to draw.");
      await savePng(c, `${stem}_cell${cell}_uv_template.png`);
    } catch (e) {
      setNote(String(e));
    }
  };
  const [cols, rows] = [Math.max(1, size[0] / 128), Math.max(1, size[1] / 128)];
  const col = cell % cols;
  const row = Math.floor(cell / cols);
  return (
    <div className="far-look">
      <h3>Far-away look of {npc.alias}</h3>
      <p className="hint">
        Click a cell of {fileName(atlas).replace(/_dx11\.texture$/i, "")} (the picture the area loads) to use it, and/or
        choose a 128 x 128 picture to paint into the chosen cell. Cells of other pictures would show pink, so only this
        picture's cells are offered. Its palette ({npc.palette}) keeps its other colours.
      </p>
      <div className="far-look-body">
        <div className="atlas-pick">
          <canvas ref={ref} width={1024} height={1280} onClick={pick} />
          <span
            className="atlas-mark"
            style={{ left: `${(col * 100) / cols}%`, top: `${(row * 100) / rows}%`, width: `${100 / cols}%`, height: `${100 / rows}%` }}
          />
        </div>
        <div className="far-look-side">
          <p>
            Cell {cell}
            {cell !== current ? ` (was ${current})` : " (its own)"}
          </p>
          <label className="file-pick">
            Picture for the cell…
            <input type="file" accept="image/png,image/jpeg,image/bmp" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          </label>
          {image && <p className="hint">Your picture goes into cell {cell}.</p>}
          <button onClick={downloadCell} title="The chosen cell as a 128 x 128 PNG, to paint over">
            Download cell {cell} (PNG)
          </button>
          <button
            onClick={downloadTemplate}
            title="Lines of the far-away body (white) and head (yellow) on the cell, 512 x 512 on a clear background: lay it over the cell picture at 4 times its size, or shrink it to 128 x 128"
          >
            Download UV template
          </button>
          <input value={modId} onChange={(e) => setModId(e.target.value)} aria-label="Mod folder name" />
          <button className="primary" onClick={save} disabled={cell === current && !image}>
            Make the mod
          </button>
          <button onClick={onClose}>Close</button>
          {note && <p className="hint">{note}</p>}
        </div>
      </div>
    </div>
  );
}

// The character maker's file library (prefab.js, built into forge-lib.js), for copying game files.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pfPromise: Promise<any> | null = null;
const pfLib = () =>
  (pfPromise ??= fetch("/forge-lib.js")
    .then((r) => r.text())
    .then((src) => new Function(src + "\nreturn PF;")()));
const enc = (t: string) => new TextEncoder().encode(t);
const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
function findBytes(d: Uint8Array, p: Uint8Array, from = 0): number {
  for (let i = d.indexOf(p[0], from); i >= 0 && i <= d.length - p.length; i = d.indexOf(p[0], i + 1)) {
    let j = 1;
    while (j < p.length && d[i + j] === p[j]) j++;
    if (j === p.length) return i;
  }
  return -1;
}
const rand16 = () => crypto.getRandomValues(new Uint8Array(16));
const gameFile = async (path: string) => new Uint8Array(await invoke<ArrayBuffer>("npc_file", { path }));
const AGENT_TYPES = "systems/population/agenttypesdata.prj";
const STATIC_AGENT_TYPES = "systems/population/staticagenttypesdata.prj";

/// The far-away heads the game's agent types use (".../x.prefab" there; the files are ".prefab_baked").
async function bulkHeads(): Promise<string[]> {
  const text = latin1((await gameFile(AGENT_TYPES)).buffer as ArrayBuffer);
  const all = [...text.matchAll(/chars\/population\/bulk\/[a-z0-9_\/]+\.prefab(?=\0)/gi)].map((m) => m[0].toLowerCase() + "_baked");
  return [...new Set(all)].filter((p) => p.startsWith("chars/population/bulk/attachments/")).sort();
}

/// Where an agent type's AgentTypeGraph sits in a population scene: its UID, close-up handle and head handle
/// (handles: 02 00 00 00 01, a 16-byte ID, a u32 length and the path).
function agentSpan(scene: Uint8Array, uid: number, head: string): { start: number; head: number; end: number } | null {
  const lead = new Uint8Array([uid & 255, (uid >> 8) & 255, (uid >> 16) & 255, uid >>> 24, 2, 0, 0, 0, 1]);
  const v = new DataView(scene.buffer, scene.byteOffset, scene.byteLength);
  const isHandle = (h: number) => h + 25 <= scene.length && scene[h] === 2 && scene[h + 1] === 0 && scene[h + 4] === 1;
  const after = (h: number) => h + 25 + v.getUint32(h + 21, true);
  for (let at = findBytes(scene, lead); at >= 0; at = findBytes(scene, lead, at + 1)) {
    const hh = after(at + 4);
    if (!isHandle(hh)) continue;
    const len = v.getUint32(hh + 21, true);
    const path = latin1(scene.slice(hh + 25, hh + 25 + len).buffer as ArrayBuffer).replace(/\0.*$/, "").toLowerCase();
    if (path === head) return { start: at, head: hh, end: hh + 25 + len };
  }
  return null;
}

/// A mod that gives a background character another far-away head, as `corusclone-test` 1.0.14 did by hand.
/// The game loads an area's far-away heads from the area's load list (`*_population.scene_baked.res`), which
/// can only be changed in place, so the new head is a copy of the chosen one under a name of the old head's
/// length: the area scene's head handle, the load list's records for the head and its model, and the agent
/// type's head all point at the copy with the same new IDs. Every character of those areas wearing the old
/// head changes with it.
/// `only` (experimental): just this character type's head handles (area scene and agent types) point at the copy,
/// the load lists are left alone, and asset-replacement keeps the copy loaded itself (keep-loaded), so the
/// characters sharing the old head keep it.
async function makeHeadMod(
  npc: NpcView,
  allWearers: NpcView[],
  newHead: string,
  modId: string,
  only: boolean,
): Promise<{ zip: Uint8Array; note: string }> {
  const wearers = only ? [npc] : allWearers;
  const PF = await pfLib();
  const H = (npc.head ?? "").toLowerCase();
  const hm = /^(.*\/)([a-z0-9_]+)\.prefab_baked$/.exec(H);
  if (!hm) throw new Error("this character has no far-away head file");
  const [, dir, hs] = hm;
  const gm = /^(.*\/)([a-z0-9_]+)\.prefab_baked$/.exec(newHead.toLowerCase());
  if (!gm) throw new Error("choose a head");
  const gs = gm[2];
  if (gs === hs) throw new Error("that is its head already");
  // the copy's name: the new head's, cut or filled to the old one's length, with a code of this mod
  let h = 0;
  for (const c of modId + "|" + newHead) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const code = h.toString(36).slice(-3).padStart(3, "0");
  let copy = gs.slice(0, Math.max(0, hs.length - 4)) + "_" + code;
  while (copy.length < hs.length) copy += "x";
  copy = copy.slice(0, hs.length);
  if (hs.length < 8) throw new Error("the old head's name is too short to fit a copy");
  // the new head and its model
  const gPrefab = await gameFile(newHead);
  const D = PF.Deps(gPrefab);
  let gModel = "";
  for (let k = 0; k < D.nrec; k++) {
    const p = String(D.path(D.recNode(k))).toLowerCase();
    if (/\.model$/.test(p) && !/_lod\d/.test(p)) gModel = p;
  }
  if (!gModel) throw new Error(fileName(newHead) + " names no model");
  const gModelFile = await gameFile(gModel.replace(/\.model$/, "_dx11.model"));
  const P = rand16(), M = rand16(), M2 = rand16();
  const modelDir = gModel.slice(0, gModel.lastIndexOf("/") + 1);
  // the copy of the head: its model renamed, its own source name (the ID agent types know it by) and its header
  const C = PF.readCharacter(gPrefab);
  let cp: Uint8Array = PF.apply(
    gPrefab,
    { internalName: C.baseName, keepId: true, pathSwaps: [{ from: gModel, path: modelDir + copy + ".model", id: M }] },
    { textures: [] },
  ).data;
  {
    const hdr = new DataView(cp.buffer, cp.byteOffset).getUint32(0) + 4;
    const lower = cp.map((c) => (c >= 65 && c <= 90 ? c + 32 : c));
    const at = findBytes(lower.subarray(0, hdr), enc("/" + gs + ".prefab\0"));
    if (at >= 0) cp.set(P, at + gs.length + 9);
  }
  const prefabPath = dir + copy + ".prefab_baked";
  const modelPath = modelDir + copy + "_dx11.model";
  const selfOf = (b: Uint8Array, name: string) => String(PF.selfPath(b)).replace(/[^/]*$/, name);
  cp = PF.retargetHeader(cp, selfOf(gPrefab, copy + ".prefab_baked"), P);
  const cm: Uint8Array = PF.retargetHeader(gModelFile, selfOf(gModelFile, copy + "_dx11.model"), M2);
  // the areas: this one, and every other where these character types walk with the same head
  const uids = wearers.map((w) => w.uid);
  const users = await invoke<[string, number, string | null][]>("npc_uid_scenes", { uids });
  const scenes = [...new Set([npc.scene, ...users.filter(([, , head]) => (head ?? "").toLowerCase() === H).map(([p]) => p)])];
  const patches: { path: string; find: Uint8Array; replace: Uint8Array }[] = [];
  const skipped: string[] = [];
  for (const scenePath of scenes) {
    const scene = await gameFile(scenePath);
    const res = await gameFile(scenePath + ".res").catch(() => null);
    const at = findBytes(scene, enc(H + "\0"));
    if (!res || at < 21 || scene[at - 21] !== 1) {
      skipped.push(scenePath);
      continue;
    }
    if (only) {
      // only this character type's head handle in the scene
      const uids = users.filter(([p]) => p === scenePath).map(([, u]) => u);
      if (scenePath === npc.scene) uids.push(npc.uid);
      let n = 0;
      for (const uid of new Set(uids)) {
        const sp = agentSpan(scene, uid, H);
        if (!sp) continue;
        const find = scene.slice(sp.start, sp.end);
        const replace = find.slice();
        replace.set(P, sp.head + 5 - sp.start);
        replace.set(enc(dir + copy + ".prefab_baked"), sp.head + 25 - sp.start);
        patches.push({ path: scenePath, find, replace });
        n++;
      }
      if (!n) skipped.push(scenePath);
      continue;
    }
    patches.push({ path: scenePath, find: enc(hs + ".prefab_baked\0"), replace: enc(copy + ".prefab_baked\0") });
    patches.push({ path: scenePath, find: scene.slice(at - 20, at - 4), replace: P });
    const R = PF.Deps(res);
    for (const [suffix, nid] of [
      [".prefab_baked", P],
      ["_dx11.model", M2],
      [".model", M],
    ] as const) {
      let rec: Uint8Array | null = null;
      for (let k = 0; k < R.nrec; k++) if (String(R.path(R.recNode(k))).toLowerCase().endsWith("/" + hs + suffix)) rec = R.recs[k];
      if (!rec) {
        if (suffix === ".prefab_baked") throw new Error(areaOf(scenePath) + "'s load list doesn't list " + hs);
        continue;
      }
      patches.push({ path: scenePath + ".res", find: enc(hs + suffix + "\0"), replace: enc(copy + suffix + "\0") });
      patches.push({ path: scenePath + ".res", find: rec.slice(28, 44), replace: nid });
    }
  }
  // the character types' own head (agent types: ".../x.prefab" with the ID the head's source name has)
  for (const w of wearers) {
    if (!w.alias) continue;
    const typesPath = w.standing ? STATIC_AGENT_TYPES : AGENT_TYPES;
    const types = await gameFile(typesPath);
    const name = enc(w.alias + "\0");
    const lead = new Uint8Array(4 + name.length);
    new DataView(lead.buffer).setUint32(0, name.length, true);
    lead.set(name, 4);
    const a = findBytes(types, lead);
    const hp = a < 0 ? -1 : findBytes(types, enc(dir + hs + ".prefab\0"), a);
    if (a < 0 || hp < 0 || hp - a > 2000 || types[hp - 21] !== 1) continue;
    const end = hp + dir.length + hs.length + 8;
    const find = types.slice(a, end);
    const replace = find.slice();
    replace.set(P, hp - 20 - a);
    replace.set(enc(copy), hp + dir.length - a);
    if (!patches.some((x) => x.path === typesPath && hexOf(x.find) === hexOf(find))) patches.push({ path: typesPath, find, replace });
  }
  const up = (p: string) => p.toUpperCase();
  const actions = [
    { typeId: "v1/register-custom-resource-action", payload: { path: up(prefabPath), srcPath: up(prefabPath) } },
    ...(only ? [{ typeId: "asset-replacement/keep-loaded", payload: { path: prefabPath } }] : []),
    { typeId: "v1/register-custom-resource-action", payload: { path: up(modelPath), srcPath: up(modelPath) } },
    ...patches.map((x) => ({ typeId: "asset-replacement/patch", payload: { path: x.path, find: hexOf(x.find), replace: hexOf(x.replace) } })),
  ];
  const changed = wearers.map((w) => w.alias ?? "#" + w.uid);
  const manifest = {
    name: `${npc.alias ?? "character"} far-away head`,
    version: "1.0.0",
    description: `Gives ${changed.join(", ")} the far-away head ${gs} (as ${copy}).`,
    dependencies: [
      { id: "asset-replacement", minVersion: only ? "1.3.0" : "1.2.0" },
      { id: "v1", minVersion: "0.2.0" },
    ],
    actions,
  };
  const zip: Uint8Array = PF.zip([
    [modId + "/mod.json", enc(JSON.stringify(manifest, null, 2))],
    [modId + "/" + up(prefabPath), cp],
    [modId + "/" + up(modelPath), cm],
  ]);
  const others = scenes.length - 1 - skipped.length;
  const note =
    (only ? `${changed.join(", ")} gets ${gs} far away (experimental: the others keep ${hs})` : `Characters wearing ${hs} far away get ${gs}: ${changed.join(", ")}`) +
    (others > 0 ? `, here and in ${others} other area${others > 1 ? "s" : ""} where they walk` : "") +
    "." +
    (skipped.length ? ` Not changed in ${skipped.map(areaOf).join(", ")} (its load list couldn't be read).` : "");
  return { zip, note };
}
const areaOf = (scenePath: string) => fileName(scenePath).replace(/_population\.scene_baked$/i, "");

/// Choose another far-away head for a background character (and every character of the area wearing the same one).
function FarHeadEditor({ npc, all, onClose }: { npc: NpcView; all: NpcView[]; onClose: () => void }) {
  const [heads, setHeads] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const [head, setHead] = useState<string | null>(null);
  const [modId, setModId] = useState(`${(npc.alias ?? "npc").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-head`.replace(/^-+/, ""));
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState(false);
  useEffect(() => {
    bulkHeads()
      .then(setHeads)
      .catch((e) => setNote(String(e)));
  }, []);
  const H = (npc.head ?? "").toLowerCase();
  const wearers = all.filter((n) => !n.placed && (n.head ?? "").toLowerCase() === H);
  const shown = (heads ?? []).filter((h) => h !== H && h.includes(filter.toLowerCase()));
  const save = async () => {
    if (!head) return;
    setBusy(true);
    setNote("Making the mod…");
    try {
      const { zip, note } = await makeHeadMod(npc, wearers, head, modId.trim().toLowerCase(), only && wearers.length > 1);
      const o = await window.__TAURI__.core.invoke<{ ok: boolean; title?: string; details?: string[] }>("package_bytes", zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer, {
        headers: { "file-name": `${modId}.zip`, "to-library": "1" },
      });
      setNote(o.ok ? `Added ${modId} to your mods. Enable it in the Mods tab. ${note}` : (o.title ?? "Couldn't add the mod"));
    } catch (e) {
      setNote("Couldn't make the mod: " + String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="far-look">
      <h3>Far-away head of {npc.alias}</h3>
      <p className="hint">
        Pick the head it wears far away. Its colours still come from its cell ({npc.atlases[0] ? `cell ${npc.atlases[0][1]}` : "none"}),
        mapped with the new head's own UVs.

        {npc.modded && " A mod already changes this character in this area: switch it off first if the new head doesn't show."}
      </p>
      <div className="far-look-body">
        <div className="far-look-side" style={{ minWidth: 280 }}>
          <input placeholder="Search heads" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ul className="head-list" style={{ maxHeight: 320, overflow: "auto", listStyle: "none", padding: 0, margin: 0 }}>
            {heads === null && <li className="hint">Reading the heads…</li>}
            {shown.map((h) => (
              <li key={h}>
                <button className={h === head ? "primary" : undefined} style={{ width: "100%", textAlign: "left" }} onClick={() => setHead(h)}>
                  {fileName(h).replace(/^pop_minifig_head_|^pop_/, "")}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="far-look-side">
          <p>Now: {fileName(npc.head)}</p>
          {npc.atlases[0] && <FarPreview head={npc.head} body={npc.body} atlas={npc.atlases[0][0]} cell={npc.atlases[0][1]} />}
          <p>New: {head ? fileName(head) : "—"}</p>
          {head && npc.atlases[0] && <FarPreview head={head} body={npc.body} atlas={npc.atlases[0][0]} cell={npc.atlases[0][1]} />}
          {wearers.length > 1 && (
            <div className="hint">
              {wearers.map((w) => w.alias ?? "#" + w.uid).join(", ")} wear the same head here.
              <label style={{ display: "block" }}>
                <input type="radio" checked={!only} onChange={() => setOnly(false)} /> Change it for all of them
              </label>
              <label style={{ display: "block" }}>
                <input type="radio" checked={only} onChange={() => setOnly(true)} /> Only {npc.alias} (experimental: the new head is
                loaded by asset-replacement instead of the area; if it shows headless far away, this doesn't work)
              </label>
            </div>
          )}
          <input value={modId} onChange={(e) => setModId(e.target.value)} aria-label="Mod folder name" />
          <button className="primary" onClick={save} disabled={!head || busy || !/^[a-z0-9_-]+$/i.test(modId.trim())}>
            Make the mod
          </button>
          <button onClick={onClose}>Close</button>
          {note && <p className="hint">{note}</p>}
        </div>
      </div>
    </div>
  );
}

/// NPC editor, stage 1 (plans/npc-editor.md): pick an area and see its background characters as the game
/// defines them. Editing comes in the next stages.
function NpcEditor({
  targets,
  installed,
  onEditCloseUp,
}: {
  targets: TargetView[];
  /// changes whenever the set of active mods changes, so the area is read again as installed
  installed: string;
  onEditCloseUp: (n: NpcEdit) => void;
}) {
  const available = targets.filter((t) => t.path);
  const [kind, setKind] = useState(available[0]?.kind ?? "steam");
  const [areas, setAreas] = useState<NpcArea[] | null>(null);
  const [area, setArea] = useState("");
  const [filter, setFilter] = useState("");
  const [npcs, setNpcs] = useState<NpcView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [looking, setLooking] = useState<NpcView | null>(null);
  const [heading, setHeading] = useState<NpcView | null>(null);
  const [reads, setReads] = useState(0);

  const open = (k: string) => {
    setBusy(true);
    setError(null);
    setAreas(null);
    setNpcs(null);
    invoke<AssetSummary>("assets_open", { kind: k })
      .then(() => invoke<NpcArea[]>("npc_areas"))
      .then(setAreas)
      .then(() => setReads((n) => n + 1))
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (available.length > 0) open(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!area) return;
    setBusy(true);
    setError(null);
    setNpcs(null);
    invoke<NpcView[]>("npc_area", { path: area })
      .then(setNpcs)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  }, [area, reads, installed]);

  if (available.length === 0) {
    return (
      <section>
        <h2>NPC editor</h2>
        <p className="hint">Choose your game folder in the Mods tab first. The NPC editor reads the areas and their characters from it.</p>
      </section>
    );
  }
  const shown = (npcs ?? []).filter((n) => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const text = [n.alias, n.lightweight, n.head, n.palette].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return (
    <section className="npcs">
      <div className="asset-bar">
        {available.length > 1 && (
          <select value={kind} onChange={(e) => setKind(e.target.value as TargetView["kind"])} aria-label="Game">
            {available.map((t) => (
              <option key={t.kind} value={t.kind}>
                {t.label}
              </option>
            ))}
          </select>
        )}
        <select value={area} onChange={(e) => setArea(e.target.value)} disabled={!areas} aria-label="Area">
          <option value="">{areas ? `Choose an area (${areas.length})` : "Reading the game files…"}</option>
          {areas?.map((a) => (
            <option key={a.path} value={a.path} title={a.path}>
              {a.name}
            </option>
          ))}
        </select>
        <input
          className="search"
          type="search"
          placeholder="Filter characters"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button disabled={busy} onClick={() => open(kind)}>
          Reload game files
        </button>
      </div>
      {error && <p className="problem">{error}</p>}
      {busy && <p className="hint">Reading…</p>}
      {heading && npcs && <FarHeadEditor npc={heading} all={npcs} onClose={() => setHeading(null)} />}
      {looking && (
        <FarLookEditor
          npc={looking}
          area={areas?.find((a) => a.path === area)?.name ?? ""}
          onClose={() => setLooking(null)}
        />
      )}
      {npcs && (
        <>
          <p className="hint">
            {npcs.filter((n) => !n.standing).length} kinds of walking character,{" "}
            {npcs.filter((n) => n.standing && !n.placed).length} standing ones and{" "}
            {npcs.filter((n) => n.placed).length} puzzle and quest characters in this area, as the game sees them with
            your installed mods. Close up they use the character file; far away, the head file on a plain body, coloured from
            the cell of the atlas picture shown.
          </p>
          {(["walking", "standing", "placed"] as const).map((group) => (
            <div key={group}>
              <h3>
                {group === "walking"
                  ? "Walking characters"
                  : group === "standing"
                    ? "Standing characters (rumours and incidental talkers)"
                    : "Puzzle and quest characters (placed by the area's other scenes)"}
              </h3>
          <ul className="npc-list">
            {shown.filter((n) => (n.placed ? "placed" : n.standing ? "standing" : "walking") === group).map((n) => (
              <li key={n.uid} className="npc">
                <div className="npc-cells">
                  {n.atlases.length === 0 ? (
                    <span className="hint">{n.placed ? "" : "no far-away picture"}</span>
                  ) : (
                    <>
                      <FarPreview head={n.head} body={n.body} atlas={n.atlases[0][0]} cell={n.atlases[0][1]} />
                      <AtlasCell atlas={n.atlases[0][0]} cell={n.atlases[0][1]} />
                      <button onClick={() => setLooking(n)} title="Another cell of the same picture, or your own picture in its cell">
                        Far-away look…
                      </button>
                      {n.head && (
                        <button onClick={() => setHeading(n)} title="Another far-away head (a copy of one of the game's, loaded in this area)">
                          Far-away head…
                        </button>
                      )}
                    </>
                  )}
                </div>
                <dl>
                  <dt>Type</dt>
                  <dd>
                    {n.alias ?? "(unknown)"} <span className="hint">#{n.uid}</span>
                  </dd>
                  <dt>Close up</dt>
                  <dd title={n.lightweight ?? ""}>{fileName(n.lightweight)}</dd>
                  <dt>Far-away head</dt>
                  <dd title={n.head ?? ""}>{fileName(n.head)}</dd>
                  <dt>Far-away body</dt>
                  <dd title={n.body ?? ""}>{fileName(n.body)}</dd>
                  <dt>Palette</dt>
                  <dd>{n.palette ?? "—"}</dd>
                  <dt></dt>
                  <dd className="npc-actions">
                    {n.modded && <span className="badge">changed by a mod</span>}
                    <button
                      disabled={!n.lightweight}
                      title={
                        n.builtIn
                          ? "Open this character from its puzzle scene in the character maker; its export changes it in that scene only"
                          : "Open this character in the character maker; its export changes it in this area only"
                      }
                      onClick={() =>
                        onEditCloseUp({
                          prefab: n.lightweight!,
                          alternates: n.alternates,
                          builtIn: n.builtIn,
                          scene: n.scene,
                          area: areas?.find((a) => a.path === area)?.name ?? n.scene,
                          uid: n.uid,
                          alias: n.alias ?? fileName(n.lightweight),
                          closeUpHandle: n.closeUpHandle,
                          prefix: n.prefix,
                          palette: n.palette,
                          far: n.atlases.length ? { head: n.head, body: n.body, atlas: n.atlases[0][0], cell: n.atlases[0][1] } : null,
                        })
                      }
                    >
                      Edit close up
                    </button>
                  </dd>
                </dl>
              </li>
            ))}
          </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function GameFiles({ targets }: { targets: TargetView[] }) {
  const available = targets.filter((t) => t.path);
  const [kind, setKind] = useState(available[0]?.kind ?? "steam");
  const [summary, setSummary] = useState<AssetSummary | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<AssetListing | null>(null);
  const [selected, setSelected] = useState<Map<string, AssetItem>>(new Map());
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);

  const replace = (item: AssetItem) =>
    invoke<string | null>("draft_pick_file", { gamePath: item.path }).then((file) => {
      if (!file) return;
      setDraft((d) => ({
        ...d,
        files: [...d.files.filter((f) => f.gamePath !== item.path), { gamePath: item.path, file }],
      }));
    });

  const open = (k: string) => {
    setOpening(true);
    setError(null);
    setSummary(null);
    setSelected(new Map());
    invoke<AssetSummary>("assets_open", { kind: k })
      .then((s) => {
        setSummary(s);
        setFolder("");
        setQuery("");
      })
      .catch((e) => setError(String(e)))
      .finally(() => setOpening(false));
  };

  useEffect(() => {
    if (!summary) return;
    const q = query.trim();
    const request = q
      ? invoke<AssetListing>("assets_search", { query: q, folder })
      : invoke<AssetListing>("assets_list", { folder });
    let current = true;
    request.then((l) => current && setListing(l)).catch((e) => current && setError(String(e)));
    return () => {
      current = false;
    };
  }, [summary, folder, query]);

  const toggle = (item: AssetItem) =>
    setSelected((old) => {
      const next = new Map(old);
      if (next.has(itemKey(item))) next.delete(itemKey(item));
      else next.set(itemKey(item), item);
      return next;
    });

  const extract = () => {
    setExtracting(true);
    const items = [...selected.values()].map((i) => ({ path: i.path, source: i.source }));
    invoke<Outcome>("assets_extract", { items })
      .then((o) => setOutcome(o.ok && o.details.length === 0 ? null : o))
      .finally(() => setExtracting(false));
  };

  const crumbs = folder ? folder.split("/") : [];

  if (available.length === 0) {
    return <p className="empty">Choose your game folder in the Mods tab first.</p>;
  }

  return (
    <section>
      <div className="toolbar">
        {available.length > 1 && (
          <select value={kind} onChange={(e) => setKind(e.target.value as TargetView["kind"])} aria-label="Game">
            {available.map((t) => (
              <option key={t.kind} value={t.kind}>
                {t.label}
              </option>
            ))}
          </select>
        )}
        <button disabled={opening} onClick={() => open(kind)}>
          {opening ? "Reading the game files…" : summary ? "Reload" : "Open game files"}
        </button>
        {summary && (
          <span className="hint">
            {summary.total.toLocaleString()} files · {summary.archives.length} archives · {summary.loose.toLocaleString()} loose
          </span>
        )}
      </div>
      {error && <div className="banner error">{error}</div>}
      {summary && summary.archiveErrors.length > 0 && (
        <div className="banner error">
          <strong>Some archives couldn't be read:</strong>
          <ul>
            {summary.archiveErrors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {outcome && (
        <div className={`banner ${outcome.ok ? "info" : "error"}`}>
          {outcome.title && <strong>{outcome.title}</strong>}
          <ul>
            {outcome.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          <button className="dismiss" onClick={() => setOutcome(null)}>
            Dismiss
          </button>
        </div>
      )}
      {summary && draft.files.length > 0 && (
        <DraftPanel draft={draft} setDraft={setDraft} onOutcome={(o) => setOutcome(o.ok && o.details.length === 0 ? null : o)} />
      )}
      {summary && listing && (
        <>
          <div className="toolbar">
            <input
              className="search"
              type="search"
              placeholder={folder ? `Search in ${folder}` : "Search all game files, e.g. clonetrooper .ghg"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button disabled={selected.size === 0 || extracting} onClick={extract}>
              {extracting ? "Extracting…" : `Extract ${selected.size || ""} selected…`}
            </button>
            {selected.size > 0 && <button onClick={() => setSelected(new Map())}>Clear</button>}
          </div>
          <nav className="crumbs">
            <button className="link" onClick={() => setFolder("")}>
              Game
            </button>
            {crumbs.map((c, i) => (
              <span key={i}>
                {" / "}
                <button className="link" onClick={() => setFolder(crumbs.slice(0, i + 1).join("/"))}>
                  {c}
                </button>
              </span>
            ))}
          </nav>
          <ul className="assets">
            {listing.folders.map((f) => (
              <li key={`d:${f}`} className="asset folder">
                <button className="link" onClick={() => setFolder(folder ? `${folder}/${f}` : f)}>
                  📁 {f}
                </button>
              </li>
            ))}
            {listing.files.map((item) => (
              <li key={itemKey(item)} className="asset">
                <label>
                  <input type="checkbox" checked={selected.has(itemKey(item))} onChange={() => toggle(item)} />
                  <span className="asset-path">{query ? item.path : item.path.split("/").pop()}</span>
                </label>
                <span className="asset-source">{item.sourceName}</span>
                <span className="asset-size">{formatSize(item.size)}</span>
                <button className="replace" onClick={() => replace(item)}>
                  Replace…
                </button>
              </li>
            ))}
            {listing.folders.length === 0 && listing.files.length === 0 && <li className="empty">Nothing here.</li>}
          </ul>
          {listing.more && <p className="hint">Showing the first {listing.files.length} files. Search to narrow it down.</p>}
        </>
      )}
    </section>
  );
}

type Tab = "mods" | "files" | "characters" | "npcs" | "meshes" | "cutscenes" | "spaceships" | "vehicles" | "levels";
const TABS: [Tab, string][] = [
  ["mods", "Mods"],
  ["files", "Game files"],
  ["characters", "Bacta Tank"],
  ["npcs", "NPC editor"],
  ["meshes", "Forge"],
  ["cutscenes", "Cutscene editor"],
  ["spaceships", "Hangar"],
  ["vehicles", "Vehicle editor"],
  ["levels", "Level editor"],
];
/// Tabs kept for editors that aren't built yet.
const PLANNED = new Set<Tab>(["cutscenes", "vehicles", "levels"]);

/// Tabs whose page takes files dropped on the window (the character maker and the tool pages).
const DROP_TABS = new Set<Tab>(["characters", "spaceships", "meshes"]);

/// A tool page from public/ (the Hangar, Forge), with the bridge in
/// public/reomp-bridge.js for saving, files dropped on the window and the game's files. With `game`, the
/// game's file index is opened first (as on the Characters tab), so the page can search and read it.
function ToolPage({ src, title, targets, game }: { src: string; title: string; targets: TargetView[]; game?: boolean }) {
  const kind = targets.find((t) => t.path)?.kind;
  const [ready, setReady] = useState(!game);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!game) return;
    if (!kind) {
      setError("Choose the game folder in the Mods tab first.");
      return;
    }
    invoke<AssetSummary>("assets_open", { kind })
      .then(() => setReady(true))
      .catch((e) => setError(String(e)));
  }, [game, kind]);
  if (error) return <p className="empty">{error}</p>;
  if (!ready) return <p className="empty">Reading the game file list…</p>;
  return <iframe className="tool-page" src={src} title={title} />;
}

function Planned({ label }: { label: string }) {
  return (
    <section>
      <h2>{label}</h2>
      <p className="empty">Coming in a later version.</p>
    </section>
  );
}

const isActive = (m: ModView) => m.enabled || m.selected !== null;

/// Active mods (enabled, or brought in as a dependency) first; the order within each group is unchanged.
/// A mod switched on moves up to the active ones, but the page doesn't scroll after it (see
/// `overflow-anchor` in index.html): the mods that were around it stay in view.
function orderMods(mods: ModView[]): ModView[] {
  return [...mods].sort((a, b) => Number(isActive(b)) - Number(isActive(a)));
}

function matchesShow(m: ModView, show: "all" | "active" | "inactive") {
  return show === "all" || (show === "active") === isActive(m);
}

function matchesQuery(m: ModView, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${m.name} ${m.id} ${m.description ?? ""}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

function App() {
  const [library, setLibrary] = useState<LibraryView | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("mods");
  // the Game section folds away beside "Add mod ZIPs…"; null = open only while no game is ticked
  const [gameOpen, setGameOpen] = useState<boolean | null>(null);
  // a background character the NPC editor sent to the character maker
  const [npcEdit, setNpcEdit] = useState<NpcEdit | null>(null);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"all" | "active" | "inactive">("all");
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const refresh = useCallback(() => {
    invoke<LibraryView>("get_library").then(setLibrary);
  }, []);

  // when mods finish deploying, the character maker reads the game file list again (mods add, replace and remove files)
  const deployState = library?.deploy.state;
  const lastDeploy = useRef(deployState);
  useEffect(() => {
    if (lastDeploy.current === "working" && deployState && deployState !== "working") toCharacterMaker({ type: "reomp-mods-changed" });
    lastDeploy.current = deployState;
  }, [deployState]);

  const showOutcome = useCallback((o: Outcome) => {
    setOutcome(o.ok && o.details.length === 0 ? null : o);
    refresh();
  }, [refresh]);

  const runImport = useCallback(
    (start: () => Promise<Outcome>) => {
      setBusy(true);
      start()
        .then(showOutcome)
        .catch((e) => showOutcome({ ok: false, title: "Import failed:", details: [String(e)] }))
        .finally(() => setBusy(false));
    },
    [showOutcome],
  );

  useEffect(() => {
    refresh();
    const subscriptions = [
      listen<null>("library-changed", refresh),
      listen<unknown>("tauri://drag-enter", () => {
        setDragging(true);
        toCharacterMaker({ type: "reomp-drag", on: true });
      }),
      listen<unknown>("tauri://drag-leave", () => {
        setDragging(false);
        toCharacterMaker({ type: "reomp-drag", on: false });
      }),
      listen<{ paths: string[]; position: { x: number; y: number } }>("tauri://drag-drop", ({ paths, position }) => {
        setDragging(false);
        // On the Characters tab a drop is meant for the character maker, not a mod import:
        // pass the files and where they landed (in the page's own coordinates).
        if (DROP_TABS.has(tabRef.current)) {
          const frame = document.querySelector<HTMLIFrameElement>("iframe.character-maker, iframe.tool-page");
          const box = frame?.getBoundingClientRect();
          const scale = window.devicePixelRatio || 1;
          toCharacterMaker({
            type: "reomp-drop",
            paths,
            x: position.x / scale - (box?.left ?? 0),
            y: position.y / scale - (box?.top ?? 0),
          });
          return;
        }
        runImport(() => invoke<Outcome>("import_zips", { paths }));
      }),
    ];
    return () => subscriptions.forEach((s) => s.then((unlisten) => unlisten()));
  }, [refresh, runImport]);

  if (!library) return <main className="app">Loading…</main>;

  const showGame = gameOpen ?? !library.targets.some((t) => t.enabled);

  return (
    <main className={`app${dragging && !DROP_TABS.has(tab) ? " dragging" : ""}`}>
      <header>
        <div className="title">
          <h1>ReOMP Mod Manager</h1>
          {library.ompVersion && <span className="version">{library.ompVersion}</span>}
        </div>
        <nav className="tabs">
          {TABS.map(([id, label]) => (
            <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <button
          className="start-game"
          disabled={!library?.targets.some((t) => t.enabled) || library?.deploy.state === "working"}
          title="Starts the game. The Mod Manager stays open."
          onClick={() =>
            invoke("launch_game").catch((e) => setOutcome({ ok: false, title: "The game didn't start", details: [String(e)] }))
          }
        >
          Start the game
        </button>
        {tab === "mods" ? (
          <span className="header-actions">
          <button
            className={showGame ? "active" : ""}
            aria-expanded={showGame}
            title="Which games OMP and your mods are installed into"
            onClick={() => setGameOpen(!showGame)}
          >
            Game {showGame ? "▴" : "▾"}
          </button>
          <button
            disabled={busy || !library.libraryDir}
            title="Mod ZIPs, or a CHARACTERPALETTEDATA.PRJ you edited: its colour changes become a mod of their own. You can also drop them on this window."
            onClick={() => runImport(() => invoke<Outcome>("pick_and_import"))}
          >
            {busy ? "Adding…" : "Add mod ZIPs…"}
          </button>
          </span>
        ) : (
          <span />
        )}
      </header>

      {tab === "files" && <GameFiles targets={library.targets} />}
      {tab === "characters" && <Characters targets={library.targets} npc={npcEdit} onLeaveNpc={() => setNpcEdit(null)} />}
      {tab === "npcs" && (
        <NpcEditor
          targets={library.targets}
          installed={library.mods.map((m) => `${m.id}@${m.enabled}:${m.selected}`).join(",")}
          onEditCloseUp={(n) => {
            setNpcEdit(n);
            setTab("characters");
          }}
        />
      )}
      {tab === "spaceships" && <ToolPage src="spaceship-editor.html" title="Hangar" targets={library.targets} game />}
      {tab === "meshes" && <ToolPage src="forge.html" title="Forge" targets={library.targets} game />}
      {PLANNED.has(tab) && <Planned label={TABS.find(([id]) => id === tab)![1]} />}
      <div hidden={tab !== "mods"}>
      <DeployBanner status={library.deploy} onRetry={() => invoke("retry_deploy").then(refresh)} />
      <section hidden={!showGame}>
        <h2>Game</h2>
        <p className="hint">
          Tick a game to install OMP{library.ompVersion ? ` (${library.ompVersion})` : ""} and your enabled mods into it.
          Changes are applied automatically. Your old <code>mods</code> folder is kept in <code>legacy-mods</code>.
        </p>
        <ul className="mods">
          {library.targets.map((t) => (
            <TargetRow key={t.kind} target={t} onOutcome={showOutcome} />
          ))}
        </ul>
      </section>

      <h2>Mods</h2>
      {library.libraryError && <div className="banner error">{library.libraryError}</div>}
      {library.watcherError && (
        <div className="banner error">
          {library.watcherError}{" "}
          <button onClick={() => invoke("retry_watcher").then(refresh)}>Retry</button>
        </div>
      )}
      {outcome && (
        <div className={`banner ${outcome.ok ? "info" : "error"}`}>
          {outcome.title && <strong>{outcome.title}</strong>}
          <ul>
            {outcome.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          {outcome.choices?.map(({ a, b, paths }) => (
            <FilePicker
              key={`${a}|${b}`}
              a={a}
              b={b}
              paths={paths}
              current={{}}
              startOpen={false}
              onOutcome={(o) =>
                o.ok && outcome.retryEnable
                  ? invoke<Outcome>("set_enabled", { id: outcome.retryEnable, enabled: true }).then(showOutcome)
                  : showOutcome(o)
              }
            />
          ))}
          {outcome.autoVersion && outcome.autoVersion.length > 0 && (
            <div className="auto-version">
              <p>
                {outcome.autoVersion.length === 1 ? "This mod has" : `${outcome.autoVersion.length} of these mods have`} no
                version. The app can add version 0.1.0 and import {outcome.autoVersion.length === 1 ? "it" : "them"}. This can cause
                problems later: if the author releases an update numbered below 0.1.0, it will look older than this copy, and the
                mods it needs are accepted at any version, so the app can't warn you about an outdated one.
              </p>
              <button onClick={() => runImport(() => invoke<Outcome>("import_with_auto_version", { paths: outcome.autoVersion }))}>
                Add version 0.1.0 and import
              </button>
            </div>
          )}
          {outcome.offer && (
            <button
              onClick={() =>
                invoke<Outcome>("set_enabled", { id: outcome.offer, enabled: true, withDependencies: true }).then(showOutcome)
              }
            >
              Enable {library.mods.find((m) => m.id === outcome.offer)?.name ?? outcome.offer} and the mods it needs
            </button>
          )}
          <button className="dismiss" onClick={() => setOutcome(null)}>
            Dismiss
          </button>
        </div>
      )}

      <p className="hint">
        Drag mod ZIPs onto this window, or use <em>Add mod ZIPs…</em>.
        {library.libraryDir && (
          <>
            {" "}
            ZIPs copied into <code>{library.libraryDir}</code> also appear here.
          </>
        )}
      </p>

      {library.mods.length === 0 ? (
        <p className="empty">No mods in the library yet.</p>
      ) : (
        <>
          <div className="toolbar">
            <input
              className="search"
              type="search"
              placeholder="Search mods by name, ID or description"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} title="Which mods to show">
              <option value="all">All mods</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </select>
          </div>
          {(() => {
            const shown = orderMods(library.mods).filter(
              (m) => matchesShow(m, show) && matchesQuery(m, query),
            );
            return shown.length === 0 ? (
              <p className="empty">No mods match.</p>
            ) : (
              <ul className="mods">
                {shown.map((m) => (
                  <ModRow key={m.id} mod={m} onOutcome={showOutcome} />
                ))}
              </ul>
            );
          })()}
        </>
      )}

      {library.legacy.length > 0 && (
        <section>
          <h2>Old mods</h2>
          <p className="hint">
            These were in your game's <code>mods</code> folder before ReOMP. Add one to the library to use it again; a missing
            version is set to 0.1.0.
          </p>
          <ul className="mods">
            {library.legacy.map((m) => (
              <li key={m.folder} className="target">
                <span className="mod-name">{m.name}</span>
                <span className="mod-id">{m.id}</span>
                <button
                  disabled={busy}
                  onClick={() => runImport(() => invoke<Outcome>("add_legacy_mod", { folder: m.folder }))}
                >
                  Add to library
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {library.invalid.length > 0 && (
        <section>
          <h2>Files that couldn't be read</h2>
          <ul className="invalid">
            {library.invalid.map((i) => (
              <li key={i.file}>
                <code>{i.file}</code>: {i.reason}
              </li>
            ))}
          </ul>
        </section>
      )}
      </div>
      {dragging && tab !== "characters" && <div className="drop-overlay">Drop mod ZIPs to add them</div>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
