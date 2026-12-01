//! NPC editor, stage 1: the background ("population") characters of an area, as the game defines them.
//! See `plans/npc-editor.md`.
//!
//! - An area's population scene (`*_population.scene_baked`) lists its agent types as `AgentTypeGraph`s:
//!   u32 agent type UID, then three resource handles (close-up "lightweight" character, far-away head,
//!   far-away body).
//! - The UID is the index into `Systems/Population/AgentTypesData.prj`, whose entries give the type's
//!   name and its palette (an index into `CharacterPaletteData.prj`).
//! - The palette's atlas list gives the far-away look: a cell of an atlas picture (8 x 10 cells of 128 px).

use serde::Serialize;

pub const AGENT_TYPES_PATH: &str = "systems/population/agenttypesdata.prj";
pub const STATIC_AGENT_TYPES_PATH: &str = "systems/population/staticagenttypesdata.prj";
/// Scene UIDs from this value up are standing ("static") characters: rumour givers, puzzle and quest talkers.
pub const STATIC_UID_BASE: u32 = 1024;
pub const SCENE_SUFFIX: &str = "_population.scene_baked";

/// A resource handle: reference type, then a flag; when set, a 16-byte ID and a path.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Handle {
    pub id: Option<String>,
    pub path: Option<String>,
}

struct Reader<'a> {
    d: &'a [u8],
    p: usize,
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        let end = self.p.checked_add(n).filter(|e| *e <= self.d.len())?;
        let s = &self.d[self.p..end];
        self.p = end;
        Some(s)
    }
    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn u32(&mut self) -> Option<u32> {
        let b = self.take(4)?;
        Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn count(&mut self, limit: usize) -> Option<usize> {
        let n = self.u32()? as usize;
        (n <= limit).then_some(n)
    }
    fn string(&mut self) -> Option<String> {
        let n = self.count(4096)?;
        let b = self.take(n)?;
        if b.last() != Some(&0) {
            return None;
        }
        Some(String::from_utf8_lossy(&b[..n - 1]).into_owned())
    }
    fn handle(&mut self) -> Option<Handle> {
        self.u32()?;
        match self.u8()? {
            0 => Some(Handle::default()),
            1 => {
                let id = hex(self.take(16)?);
                let path = self.string()?;
                Some(Handle { id: Some(id), path: Some(path) })
            }
            _ => None,
        }
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn find(d: &[u8], pat: &[u8], from: usize) -> Option<usize> {
    d.get(from..)?.windows(pat.len()).position(|w| w == pat).map(|i| i + from)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentType {
    pub alias: String,
    pub lightweight: Handle,
    pub head: Handle,
    pub body: Handle,
    pub palette: u32,
}

/// Every entry of `AgentTypesData.prj`, in order (the index is the agent type UID).
pub fn parse_agent_types(d: &[u8]) -> Result<Vec<AgentType>, String> {
    let olst = find(d, b"OLST\0", 0).ok_or("not an agent types file (no object list)")?;
    let mobj = find(d, b"MOBJ\0", olst).ok_or("not an agent types file (no object)")?;
    let mut r = Reader { d, p: mobj + 5 };
    let bad = || "the agent types file has data this version doesn't understand".to_string();
    r.u32().ok_or_else(bad)?;
    let n = r.count(100_000).ok_or_else(bad)?;
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let mut entry = || -> Option<AgentType> {
            let alias = r.string()?;
            r.u32()?; // speed
            let lightweight = r.handle()?;
            let head = r.handle()?;
            let body = r.handle()?;
            let palette = r.u32()?;
            r.u32()?; // faction flags
            let needs = r.count(1000)?;
            r.take(needs * 4)?;
            let refs = r.count(1000)?;
            r.take(refs * 2)?;
            r.u8()?; // is always loaded
            Some(AgentType { alias, lightweight, head, body, palette })
        };
        out.push(entry().ok_or_else(bad)?);
    }
    Ok(out)
}

/// Every entry of `StaticAgentTypesData.prj` (scene UID minus 1024): alias, the three handles, palette index,
/// idle animation and a "look at player" flag.
pub fn parse_static_agent_types(d: &[u8]) -> Result<Vec<AgentType>, String> {
    let olst = find(d, b"OLST\0", 0).ok_or("not an agent types file (no object list)")?;
    let mobj = find(d, b"MOBJ\0", olst).ok_or("not an agent types file (no object)")?;
    let mut r = Reader { d, p: mobj + 5 };
    let bad = || "the standing agent types file has data this version doesn't understand".to_string();
    r.u32().ok_or_else(bad)?;
    let n = r.count(100_000).ok_or_else(bad)?;
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let mut entry = || -> Option<AgentType> {
            let alias = r.string()?;
            let lightweight = r.handle()?;
            let head = r.handle()?;
            let body = r.handle()?;
            let palette = r.u32()?;
            r.string()?; // idle animation
            r.u8()?; // should look at player
            Some(AgentType { alias, lightweight, head, body, palette })
        };
        out.push(entry().ok_or_else(bad)?);
    }
    Ok(out)
}

/// The `asset-replacement/patch` actions of the mods installed in the game for one game file, applied to
/// its bytes the way asset-replacement applies them while the game unpacks it.
pub fn apply_installed_patches(game_dir: &std::path::Path, path: &str, mut bytes: Vec<u8>) -> Vec<u8> {
    let Ok(dirs) = std::fs::read_dir(game_dir.join("mods")) else { return bytes };
    let want = path.replace('\\', "/").to_ascii_lowercase();
    for dir in dirs.flatten() {
        let Ok(text) = std::fs::read_to_string(dir.path().join("mod.json")) else { continue };
        let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        let Some(actions) = json.get("actions").and_then(|a| a.as_array()) else { continue };
        for a in actions {
            if a.get("typeId").and_then(|t| t.as_str()) != Some("asset-replacement/patch") {
                continue;
            }
            let p = &a["payload"];
            let target = p.get("path").and_then(|v| v.as_str()).unwrap_or("").replace('\\', "/").to_ascii_lowercase();
            if target != want {
                continue;
            }
            let (Some(f), Some(r)) = (p.get("find").and_then(|v| v.as_str()).and_then(unhex), p.get("replace").and_then(|v| v.as_str()).and_then(unhex)) else { continue };
            if f.is_empty() || f.len() != r.len() {
                continue;
            }
            let mut from = 0;
            while let Some(at) = find(&bytes, &f, from) {
                bytes[at..at + r.len()].copy_from_slice(&r);
                from = at + r.len();
            }
        }
    }
    bytes
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    let clean: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 2 != 0 {
        return None;
    }
    clean
        .chunks(2)
        .map(|c| u8::from_str_radix(std::str::from_utf8(c).ok()?, 16).ok())
        .collect()
}

/// One `AgentTypeGraph` of an area's population scene.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneAgent {
    pub uid: u32,
    /// The UID and the close-up handle as stored, for patches.
    pub raw: Vec<u8>,
    pub lightweight: Handle,
    pub head: Handle,
    pub body: Handle,
}

/// The agent types an area's population scene loads: every run of three resource handles preceded by a UID.
/// Scenes store handles as reference type 2, a set flag, the ID and the path.
pub fn parse_scene_agents(d: &[u8]) -> Vec<SceneAgent> {
    const START: &[u8] = &[2, 0, 0, 0, 1];
    let mut out: Vec<SceneAgent> = Vec::new();
    let mut from = 4;
    while let Some(at) = find(d, START, from) {
        from = at + 1;
        let mut r = Reader { d, p: at };
        let (Some(lightweight), Some(head), Some(body)) = (r.handle(), r.handle(), r.handle()) else { continue };
        let prefab = |h: &Handle| h.path.as_deref().is_some_and(|p| p.to_ascii_lowercase().ends_with(".prefab_baked"));
        let empty_or_prefab = |h: &Handle| h.path.is_none() || prefab(h);
        if !prefab(&lightweight) || !empty_or_prefab(&head) || !empty_or_prefab(&body) {
            continue;
        }
        let uid = u32::from_le_bytes([d[at - 4], d[at - 3], d[at - 2], d[at - 1]]);
        let mut close_up = Reader { d, p: at };
        close_up.handle();
        let raw = d[at - 4..close_up.p].to_vec();
        out.push(SceneAgent { uid, raw, lightweight, head, body });
        from = r.p;
    }
    out
}

/// Decodes BC1 blocks (8 bytes per 4 x 4 pixels) to RGBA.
pub fn decode_bc1(data: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut out = vec![0u8; width * height * 4];
    let bw = width / 4;
    for by in 0..height / 4 {
        for bx in 0..bw {
            let at = (by * bw + bx) * 8;
            let Some(b) = data.get(at..at + 8) else { return out };
            let c0 = u16::from_le_bytes([b[0], b[1]]);
            let c1 = u16::from_le_bytes([b[2], b[3]]);
            let rgb = |c: u16| {
                let r = ((c >> 11) & 31) as u32;
                let g = ((c >> 5) & 63) as u32;
                let b = (c & 31) as u32;
                [(r * 255 + 15) / 31, (g * 255 + 31) / 63, (b * 255 + 15) / 31]
            };
            let (a, z) = (rgb(c0), rgb(c1));
            let mix = |wa: u32, wz: u32, d: u32| [0, 1, 2].map(|i| (a[i] * wa + z[i] * wz) / d);
            let colours: [[u32; 4]; 4] = if c0 > c1 {
                let m1 = mix(2, 1, 3);
                let m2 = mix(1, 2, 3);
                [[a[0], a[1], a[2], 255], [z[0], z[1], z[2], 255], [m1[0], m1[1], m1[2], 255], [m2[0], m2[1], m2[2], 255]]
            } else {
                let m = mix(1, 1, 2);
                [[a[0], a[1], a[2], 255], [z[0], z[1], z[2], 255], [m[0], m[1], m[2], 255], [0, 0, 0, 0]]
            };
            let bits = u32::from_le_bytes([b[4], b[5], b[6], b[7]]);
            for k in 0..16 {
                let c = colours[((bits >> (2 * k)) & 3) as usize];
                let (x, y) = (bx * 4 + k % 4, by * 4 + k / 4);
                let o = (y * width + x) * 4;
                for i in 0..4 {
                    out[o + i] = c[i] as u8;
                }
            }
        }
    }
    out
}

/// Atlas pictures: 1024 x 1280 BC1 with one mip level, stored at the end of the game texture.
pub const ATLAS_W: usize = 1024;
pub const ATLAS_H: usize = 1280;
pub const CELL: usize = 128;

/// One 128 x 128 cell of an atlas picture, as RGBA.
pub fn atlas_cell(texture: &[u8], cell: usize) -> Result<Vec<u8>, String> {
    let size = ATLAS_W * ATLAS_H / 2;
    if texture.len() < size {
        return Err("the atlas picture is smaller than expected".into());
    }
    let columns = ATLAS_W / CELL;
    if cell >= columns * (ATLAS_H / CELL) {
        return Err(format!("the atlas picture has no cell {cell}"));
    }
    let data = &texture[texture.len() - size..];
    // decode the cell's block rows only
    let (cx, cy) = (cell % columns, cell / columns);
    let blocks_per_row = ATLAS_W / 4;
    let mut cell_blocks = Vec::with_capacity(CELL * CELL / 2);
    for row in 0..CELL / 4 {
        let start = ((cy * CELL / 4 + row) * blocks_per_row + cx * CELL / 4) * 8;
        cell_blocks.extend_from_slice(&data[start..start + CELL / 4 * 8]);
    }
    Ok(decode_bc1(&cell_blocks, CELL, CELL))
}

/// What the NPC editor shows for one agent type of an area.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NpcView {
    pub uid: u32,
    /// Standing characters (rumour givers, puzzle and quest talkers) rather than walking ones.
    pub standing: bool,
    /// Something in it differs from the game's own files (a mod is installed that changes it).
    pub modded: bool,
    /// The area's population scene, and the raw bytes of this entry's UID and close-up handle (hex), which an
    /// export patches.
    pub scene: String,
    pub close_up_handle: String,
    /// The agent type's name from AgentTypesData, if the UID is in it.
    pub alias: Option<String>,
    pub lightweight: Option<String>,
    pub head: Option<String>,
    pub body: Option<String>,
    pub palette: Option<String>,
    /// Far-away pictures: atlas texture path and cell.
    pub atlases: Vec<(String, i32)>,
}

pub struct Sources<'a> {
    pub scene_path: &'a str,
    pub scene: &'a [u8],
    /// The same scene as the game ships it, to mark what mods changed.
    pub original_scene: &'a [u8],
    pub agent_types: &'a [AgentType],
    pub static_agent_types: &'a [AgentType],
    pub palettes: &'a [crate::palette::Collection],
}

pub fn describe(src: &Sources) -> Vec<NpcView> {
    let agents = parse_scene_agents(src.scene);
    let original = parse_scene_agents(src.original_scene);
    let mut out = Vec::new();
    for a in &agents {
        if out.iter().any(|v: &NpcView| v.uid == a.uid) {
            continue;
        }
        // a background character has a close-up character file; entries without one aren't characters
        if a.lightweight.path.as_deref().map_or(true, |p| !p.to_ascii_lowercase().starts_with("chars/")) {
            continue;
        }
        let standing = a.uid >= STATIC_UID_BASE;
        let t = if standing {
            src.static_agent_types.get((a.uid - STATIC_UID_BASE) as usize)
        } else {
            src.agent_types.get(a.uid as usize)
        };
        let collection = t.and_then(|t| src.palettes.get(t.palette as usize));
        let modded = original.iter().find(|o| o.uid == a.uid) != Some(a);
        out.push(NpcView {
            uid: a.uid,
            standing,
            modded,
            scene: src.scene_path.to_string(),
            close_up_handle: hex(&a.raw),
            alias: t.map(|t| t.alias.clone()),
            lightweight: a.lightweight.path.clone(),
            head: a.head.path.clone(),
            body: a.body.path.clone(),
            palette: collection.map(|c| c.name.clone()),
            atlases: collection
                .map(|c| c.atlases.iter().filter_map(|(p, i)| Some((p.clone()?.to_ascii_lowercase(), *i))).collect())
                .unwrap_or_default(),
        });
    }
    out
}

/// A short name for an area from its scene path: `…/federal_district/federal_district_population.scene_baked`
/// becomes "federal district".
pub fn area_name(path: &str) -> String {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.trim_end_matches(SCENE_SUFFIX).replace('_', " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn handle(path: &str, id: u8) -> Vec<u8> {
        let mut v = vec![2, 0, 0, 0, 1];
        v.extend([id; 16]);
        v.extend(((path.len() + 1) as u32).to_le_bytes());
        v.extend(path.as_bytes());
        v.push(0);
        v
    }

    #[test]
    fn finds_scene_agents() {
        let mut d = vec![9, 9, 9, 9];
        d.extend(539u32.to_le_bytes());
        d.extend(handle("chars/population/goons/pop_light_clonetrooper_coruscant.prefab_baked", 1));
        d.extend(handle("chars/population/bulk/attachments/pop_minifig_head_clonetrooperhat.prefab_baked", 2));
        d.extend(handle("chars/population/bulk/minifig/pop_bulk_minifig.prefab_baked", 3));
        d.extend([0xa3, 0, 0, 0]);
        let agents = parse_scene_agents(&d);
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0].uid, 539);
        assert!(agents[0].head.path.as_deref().unwrap().ends_with("clonetrooperhat.prefab_baked"));
    }

    #[test]
    fn decodes_bc1() {
        // c0 = white, c1 = black, all pixels index 0 except the first (index 1)
        let block = [0xff, 0xff, 0, 0, 1, 0, 0, 0];
        let px = decode_bc1(&block, 4, 4);
        assert_eq!(&px[0..4], &[0, 0, 0, 255]);
        assert_eq!(&px[4..8], &[255, 255, 255, 255]);
    }

    #[test]
    fn names_areas() {
        assert_eq!(
            area_name("levels/hub/planets/coruscant/locations/towns/federal_district/federal_district_population.scene_baked"),
            "federal district"
        );
    }
}
