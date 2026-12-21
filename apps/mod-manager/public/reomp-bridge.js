// Bridge for the tool pages shown in the Mod Manager's tabs (colour editor, mesh import).
// Inside the manager a page can't download files and doesn't see dropped files (the window
// takes the drop), so: REOMP.save(name, bytes) opens a save dialog, and dropped files arrive
// as File objects through window.REOMP_OPEN(files), which each page defines.
window.REOMP = (() => {
  const tauri = (window.parent && window.parent.__TAURI__) || window.__TAURI__;
  if (!tauri) return null;
  const invoke = (cmd, args, opts) => tauri.core.invoke(cmd, args, opts);
  window.addEventListener("message", async (e) => {
    if (e.source !== window.parent || !e.data || e.data.type !== "reomp-drop") return;
    const files = [];
    for (const path of e.data.paths) {
      const name = path.split(/[\\/]/).pop();
      try { files.push(new File([await invoke("read_dropped", { path })], name)); }
      catch (err) { console.error("Could not read " + name, err); }
    }
    if (files.length && window.REOMP_OPEN) window.REOMP_OPEN(files);
  });
  const LOOSE = 4294967295;
  let list = null;
  return {
    // the game's files (the manager's index of its archives, and mod files it put in the game folder)
    // whose path matches `re`: [{path, source, from}]
    async gameFiles(re) {
      if (!list) {
        const text = new TextDecoder().decode(await invoke("assets_paths"));
        const lines = text.split("\n");
        const archives = lines[0] ? lines[0].split("\t") : [];
        list = [];
        for (let i = 1; i < lines.length; i++) {
          const line = lines[i];
          if (!line) continue;
          const tab = line.indexOf("\t");
          const src = line.slice(0, tab), path = line.slice(tab + 1);
          const loose = src.startsWith("L:");
          list.push({ path, source: loose ? LOOSE : Number(src), from: loose ? "mod " + src.slice(2) : archives[Number(src)] || "archive" });
        }
      }
      return list.filter((e) => re.test(e.path));
    },
    async readGame(e) {
      return new Uint8Array(await invoke("assets_read", { path: e.path, source: e.source }));
    },
    // adds a mod ZIP to the player's library (the same import as a dropped ZIP); resolves to the message to show
    async addToLibrary(name, zip) {
      const o = await invoke("package_bytes", zip instanceof Uint8Array ? zip : new Uint8Array(zip), { headers: { "file-name": name, "to-library": "1" } });
      if (!o.ok) throw new Error([o.title, ...(o.details || [])].filter(Boolean).join(" "));
      return "Added " + name + " to your mods. Enable it in the Mods tab." + (o.details && o.details.length ? " " + o.details.join(" ") : "");
    },
    // an installed mod's mod.json (text), by its id
    async manifest(id) {
      return invoke("mod_manifest", { id });
    },
    // replaces files inside an installed mod with those of `zip` (paths relative to the mod folder, mod.json included),
    // the same update the Bacta Tank makes; resolves to the manager's message
    async update(id, zip) {
      const o = await invoke("package_update", zip instanceof Uint8Array ? zip : new Uint8Array(zip), { headers: { "mod-id": id } });
      if (!o.ok) throw new Error([o.title, ...(o.details || [])].filter(Boolean).join(" "));
      return (o.details || []).join(" ");
    },
    // resolves to the message to show ("Saved C:\…\file.gsc.") or "" when the dialog was closed
    async save(name, bytes) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const o = await invoke("save_bytes", data, { headers: { "file-name": name } });
      if (!o.ok) throw new Error([o.title, ...(o.details || [])].filter(Boolean).join(" "));
      return (o.details || []).join(" ");
    },
  };
})();
