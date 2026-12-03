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
  return {
    // resolves to the message to show ("Saved C:\…\file.gsc.") or "" when the dialog was closed
    async save(name, bytes) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const o = await invoke("save_bytes", data, { headers: { "file-name": name } });
      if (!o.ok) throw new Error([o.title, ...(o.details || [])].filter(Boolean).join(" "));
      return (o.details || []).join(" ");
    },
  };
})();
