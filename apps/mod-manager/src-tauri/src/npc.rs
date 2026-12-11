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
/// A mod's picture for one atlas cell: {atlas, cell, srcPath} (raw 128 x 128 RGBA). population-palette serves
/// the atlas copies the manager paints from all enabled mods.
pub const CELL_ACTION: &str = "population-palette/cell";
/// Where the manager writes the painted atlas copies inside population-palette, and their list.
pub const ATLAS_DIR: &str = "merged/atlas";
pub const ATLAS_LIST: &str = "merged/atlases.json";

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

/// The usual atlas picture: 1024 x 1280 BC1 with one mip level, stored at the end of the game texture, an
/// 8 x 10 grid of 128-pixel cells. Other atlases (other sizes, mip levels or BC3) are read through their header.
pub const ATLAS_W: usize = 1024;
pub const ATLAS_H: usize = 1280;
pub const CELL: usize = 128;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Bc {
    Bc1,
    Bc3,
}

/// Size, format and where the full-size picture starts in a game texture.
#[derive(Debug)]
struct TextureInfo {
    w: usize,
    h: usize,
    mips: usize,
    bc: Bc,
    data: usize,
}

fn mip_bytes(bc: Bc, w: usize, h: usize) -> usize {
    w.div_ceil(4).max(1) * h.div_ceil(4).max(1) * if bc == Bc::Bc1 { 8 } else { 16 }
}

/// Reads the texture's "RTXT" block (big-endian width, height, mip count and format code); the picture data
/// (every mip level, largest first) ends the file. A file without the block is taken as the usual atlas.
fn texture_info(t: &[u8]) -> Result<TextureInfo, String> {
    let be = |at: usize| t.get(at..at + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize);
    let first = be(0).map(|n| n + 4).unwrap_or(0);
    let rtxt = (first..t.len().saturating_sub(4).min(first + 4096)).find(|&i| &t[i..i + 4] == b"RTXT");
    let Some(rt) = rtxt else {
        let size = ATLAS_W * ATLAS_H / 2;
        if t.len() < size {
            return Err("the atlas picture is smaller than expected".into());
        }
        return Ok(TextureInfo { w: ATLAS_W, h: ATLAS_H, mips: 1, bc: Bc::Bc1, data: t.len() - size });
    };
    let (w, h, mips, code) = (
        be(rt + 8).unwrap_or(0),
        be(rt + 12).unwrap_or(0),
        be(rt + 20).unwrap_or(1).max(1),
        be(rt + 28).unwrap_or(1),
    );
    if w == 0 || h == 0 || w > 8192 || h > 8192 {
        return Err(format!("the atlas picture has an unexpected size ({w} x {h})"));
    }
    let total = |bc: Bc| (0..mips).map(|m| mip_bytes(bc, (w >> m).max(1), (h >> m).max(1))).sum::<usize>();
    let room = t.len() - rt;
    // the format codes seen: 1 BC1, 3/6/0x1a BC3 (0x1f is BC7, which is not read here); the data size decides
    // when the code and the size disagree
    let mut bc = match code {
        1 => Bc::Bc1,
        3 | 6 | 0x1a => Bc::Bc3,
        _ if total(Bc::Bc1) <= room && total(Bc::Bc3) > room => Bc::Bc1,
        _ => return Err(format!("the atlas picture uses format {code:#x}, which the manager cannot read yet")),
    };
    if total(bc) > room {
        bc = Bc::Bc1;
    }
    if total(bc) > room {
        return Err("the atlas picture is smaller than its header says".into());
    }
    Ok(TextureInfo { w, h, mips, bc, data: t.len() - total(bc) })
}

/// Decodes the full-size picture of a texture to RGBA.
fn decode_picture(t: &[u8], info: &TextureInfo) -> Vec<u8> {
    let d = &t[info.data..];
    match info.bc {
        Bc::Bc1 => decode_bc1(d, info.w, info.h),
        Bc::Bc3 => {
            // colour from each block's second half (BC1 colours), alpha from the first half
            let (bw, bh) = (info.w.div_ceil(4), info.h.div_ceil(4));
            let mut colour = Vec::with_capacity(bw * bh * 8);
            for b in 0..bw * bh {
                colour.extend_from_slice(d.get(b * 16 + 8..b * 16 + 16).unwrap_or(&[0; 8]));
            }
            let mut out = decode_bc1(&colour, info.w, info.h);
            for b in 0..bw * bh {
                let Some(a) = d.get(b * 16..b * 16 + 8) else { break };
                let (a0, a1) = (a[0] as u32, a[1] as u32);
                let levels: [u32; 8] = if a0 > a1 {
                    [a0, a1, (6 * a0 + a1) / 7, (5 * a0 + 2 * a1) / 7, (4 * a0 + 3 * a1) / 7, (3 * a0 + 4 * a1) / 7, (2 * a0 + 5 * a1) / 7, (a0 + 6 * a1) / 7]
                } else {
                    [a0, a1, (4 * a0 + a1) / 5, (3 * a0 + 2 * a1) / 5, (2 * a0 + 3 * a1) / 5, (a0 + 4 * a1) / 5, 0, 255]
                };
                let bits = a[2..8].iter().rev().fold(0u64, |acc, &x| (acc << 8) | x as u64);
                for k in 0..16 {
                    let (x, y) = ((b % bw) * 4 + k % 4, (b / bw) * 4 + k / 4);
                    if x < info.w && y < info.h {
                        out[(y * info.w + x) * 4 + 3] = levels[((bits >> (3 * k)) & 7) as usize] as u8;
                    }
                }
            }
            out
        }
    }
}

/// Nearest-pixel resize of an RGBA picture.
fn resize(rgba: &[u8], w: usize, h: usize, to_w: usize, to_h: usize) -> Vec<u8> {
    if (w, h) == (to_w, to_h) {
        return rgba.to_vec();
    }
    let mut out = vec![0u8; to_w * to_h * 4];
    for y in 0..to_h {
        for x in 0..to_w {
            let (sx, sy) = (x * w / to_w, y * h / to_h);
            out[(y * to_w + x) * 4..(y * to_w + x) * 4 + 4].copy_from_slice(&rgba[(sy * w + sx) * 4..(sy * w + sx) * 4 + 4]);
        }
    }
    out
}

/// One cell of an atlas picture, as 128 x 128 RGBA. Cells are always 128 pixels: a 1024-wide atlas has 8
/// columns, a 512-wide one 4, numbered row by row.
pub fn atlas_cell(texture: &[u8], cell: usize) -> Result<Vec<u8>, String> {
    let info = texture_info(texture)?;
    let columns = info.w / CELL;
    if columns == 0 || cell >= columns * (info.h / CELL) {
        return Err(format!("the atlas picture ({} x {}) has no cell {cell}", info.w, info.h));
    }
    let (cx, cy) = (cell % columns, cell / columns);
    if info.bc == Bc::Bc1 {
        // decode the cell's block rows only
        let blocks_per_row = info.w.div_ceil(4);
        let mut cell_blocks = Vec::with_capacity(CELL * CELL / 2);
        for row in 0..CELL / 4 {
            let start = info.data + ((cy * CELL / 4 + row) * blocks_per_row + cx * CELL / 4) * 8;
            cell_blocks.extend_from_slice(texture.get(start..start + CELL / 4 * 8).ok_or("the atlas picture is cut short")?);
        }
        return Ok(decode_bc1(&cell_blocks, CELL, CELL));
    }
    let all = decode_picture(texture, &info);
    let mut out = vec![0u8; CELL * CELL * 4];
    for y in 0..CELL {
        let from = ((cy * CELL + y) * info.w + cx * CELL) * 4;
        out[y * CELL * 4..(y + 1) * CELL * 4].copy_from_slice(&all[from..from + CELL * 4]);
    }
    Ok(out)
}

/// The whole atlas picture at its own size: width and height (u32 little-endian), then RGBA.
pub fn atlas_rgba(texture: &[u8]) -> Result<Vec<u8>, String> {
    let info = texture_info(texture)?;
    let mut out = (info.w as u32).to_le_bytes().to_vec();
    out.extend((info.h as u32).to_le_bytes());
    out.extend(decode_picture(texture, &info));
    Ok(out)
}

/// Encodes one 4 x 4 RGBA block as BC1 (four colours: the block's darkest and brightest corners of its
/// colour box and two between).
fn encode_bc1_block(px: &[[u8; 4]; 16]) -> [u8; 8] {
    let mut lo = [255u8; 3];
    let mut hi = [0u8; 3];
    for p in px {
        for i in 0..3 {
            lo[i] = lo[i].min(p[i]);
            hi[i] = hi[i].max(p[i]);
        }
    }
    let pack = |c: [u8; 3]| ((c[0] as u16 >> 3) << 11) | ((c[1] as u16 >> 2) << 5) | (c[2] as u16 >> 3);
    let (mut c0, mut c1) = (pack(hi), pack(lo));
    if c0 < c1 {
        std::mem::swap(&mut c0, &mut c1);
    }
    let mut out = [0u8; 8];
    out[0..2].copy_from_slice(&c0.to_le_bytes());
    out[2..4].copy_from_slice(&c1.to_le_bytes());
    if c0 == c1 {
        return out; // every pixel uses colour 0
    }
    let unpack = |c: u16| [((c >> 11) & 31) as i32 * 255 / 31, ((c >> 5) & 63) as i32 * 255 / 63, (c & 31) as i32 * 255 / 31];
    let (a, z) = (unpack(c0), unpack(c1));
    let palette = [a, z, [0, 1, 2].map(|i| (2 * a[i] + z[i]) / 3), [0, 1, 2].map(|i| (a[i] + 2 * z[i]) / 3)];
    let mut bits = 0u32;
    for (k, p) in px.iter().enumerate() {
        let best = (0..4)
            .min_by_key(|&j| (0..3).map(|i| (p[i] as i32 - palette[j][i]).pow(2)).sum::<i32>())
            .unwrap_or(0);
        bits |= (best as u32) << (2 * k);
    }
    out[4..8].copy_from_slice(&bits.to_le_bytes());
    out
}

/// The atlas picture with one cell replaced by a 128 x 128 RGBA image.
pub fn paint_cell(texture: &[u8], cell: usize, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let info = texture_info(texture)?;
    if info.bc != Bc::Bc1 {
        return Err(format!("this atlas picture ({:?}) cannot be painted yet; pick one of its cells instead", info.bc));
    }
    if rgba.len() != CELL * CELL * 4 {
        return Err(format!("the picture for a cell must be {CELL} x {CELL} pixels"));
    }
    let columns = info.w / CELL;
    if columns == 0 || cell >= columns * (info.h / CELL) {
        return Err(format!("the atlas picture ({} x {}) has no cell {cell}", info.w, info.h));
    }
    let mut out = texture.to_vec();
    let (cx, cy) = (cell % columns, cell / columns);
    // every mip level down to cells of 4 pixels gets the picture, halved each time
    let mut picture = rgba.to_vec();
    let mut base = info.data;
    for m in 0..info.mips {
        let (w, h, size) = ((info.w >> m).max(1), (info.h >> m).max(1), CELL >> m);
        if size < 4 {
            break;
        }
        for by in 0..size / 4 {
            for bx in 0..size / 4 {
                let mut px = [[0u8; 4]; 16];
                for k in 0..16 {
                    let (x, y) = (bx * 4 + k % 4, by * 4 + k / 4);
                    let o = (y * size + x) * 4;
                    px[k] = [picture[o], picture[o + 1], picture[o + 2], picture[o + 3]];
                }
                let at = base + ((cy * size / 4 + by) * w.div_ceil(4) + cx * size / 4 + bx) * 8;
                out[at..at + 8].copy_from_slice(&encode_bc1_block(&px));
            }
        }
        base += mip_bytes(Bc::Bc1, w, h);
        let half = size / 2;
        let mut next = vec![0u8; half * half * 4];
        for y in 0..half {
            for x in 0..half {
                for c in 0..4 {
                    let at = |dx: usize, dy: usize| picture[((2 * y + dy) * size + 2 * x + dx) * 4 + c] as u32;
                    next[(y * half + x) * 4 + c] = ((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1) + 2) / 4) as u8;
                }
            }
        }
        picture = next;
    }
    Ok(out)
}

/// The bytes of a palette collection's name and atlas list up to the cell index of its entry for `atlas`,
/// and the same bytes with that index set to `cell`: an unpack patch that moves the collection's far-away
/// look to another cell of the same picture.
pub fn cell_patch(palette: &[u8], collection: &str, atlas: &str, cell: i32) -> Result<(Vec<u8>, Vec<u8>), String> {
    let mut name = ((collection.len() + 1) as u32).to_le_bytes().to_vec();
    name.extend(collection.as_bytes());
    name.push(0);
    let start = find(palette, &name, 0).ok_or_else(|| format!("the palette has no {collection}"))?;
    let mut r = Reader { d: palette, p: start + name.len() };
    let bad = || format!("{collection}'s far-away pictures couldn't be read");
    let n = r.count(64).ok_or_else(bad)?;
    for _ in 0..n {
        r.u32().ok_or_else(bad)?;
        r.u32().ok_or_else(bad)?;
        let path = if r.u8().ok_or_else(bad)? != 0 {
            r.take(16).ok_or_else(bad)?;
            Some(r.string().ok_or_else(bad)?)
        } else {
            None
        };
        let at = r.p;
        r.u32().ok_or_else(bad)?;
        if path.is_some_and(|p| p.eq_ignore_ascii_case(atlas)) {
            let find_bytes = palette[start..at + 4].to_vec();
            let mut replace = find_bytes.clone();
            let k = replace.len() - 4;
            replace[k..].copy_from_slice(&cell.to_le_bytes());
            return Ok((find_bytes, replace));
        }
    }
    Err(format!("{collection} doesn't use {atlas}"))
}

/// One file of a mod package.
pub fn read_zip_entry(zip: &std::path::Path, name: &str) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(zip).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let mut entry = archive.by_name(name).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    std::io::Read::read_to_end(&mut entry, &mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

/// A file from the game's archives (the last archive holding it), without loose copies or mods.
pub fn read_game_archive_file(game_dir: &std::path::Path, path: &str) -> Result<Vec<u8>, String> {
    let wanted = path.replace('\\', "/").to_ascii_lowercase();
    let codecs = crate::assets::GameCodecs::for_game(game_dir);
    let mut found = None;
    for file in crate::assets::archive_files(game_dir) {
        let Ok(archive) = crate::dat::Archive::open(&file) else { continue };
        if let Some(entry) = archive.entries.iter().find(|e| e.path == wanted) {
            found = Some((file.clone(), entry.clone()));
        }
    }
    let (file, entry) = found.ok_or_else(|| format!("{path} isn't in the game's archives"))?;
    let mut f = std::fs::File::open(&file).map_err(|e| format!("can't open {}: {e}", file.display()))?;
    crate::dat::read_entry(&mut f, &entry, &codecs)
}

/// What the NPC editor shows for one agent type of an area./// What the NPC editor shows for one agent type of an area.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NpcView {
    pub uid: u32,
    /// Standing characters (rumour givers, puzzle and quest talkers) rather than walking ones.
    pub standing: bool,
    /// A character placed by one of the area's other scenes (puzzles, quests), not by its population.
    pub placed: bool,
    /// How many bytes of `close_up_handle` come before the handle itself (the UID for population entries).
    pub prefix: u32,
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
    /// A character whose prefab the scene builds in (quest and puzzle characters such as
    /// `chars/minifig/clonetrooper/clonetrooper_quest.prefab`): there is no handle to point elsewhere, so the
    /// character maker reads it from the scene and its export replaces that scene.
    pub built_in: bool,
    /// Prefabs to open in the character maker when the first shows no parts (a quest variant that only
    /// changes its base character: `clonetrooper_quest` falls back to `clonetrooper`).
    pub alternates: Vec<String>,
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
            placed: false,
            prefix: 4,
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
            built_in: false,
            alternates: Vec::new(),
        });
    }
    out
}

/// Characters an area's other scenes place (puzzle and quest characters): every resource handle to a
/// character prefab outside the far-away parts, once per scene and path. Their export patches the handle
/// itself, so every use of that character in that scene changes.
pub fn placed_characters(scene_path: &str, scene: &[u8], original: &[u8], next_uid: &mut u32) -> Vec<NpcView> {
    const START: &[u8] = &[2, 0, 0, 0, 1];
    let originals: Vec<Vec<u8>> = handles_in(original, START).into_iter().map(|(raw, _)| raw).collect();
    let mut out: Vec<NpcView> = Vec::new();
    for (raw, path) in handles_in(scene, START) {
        let lower = path.to_ascii_lowercase();
        if !lower.starts_with("chars/") || !lower.ends_with(".prefab_baked") || lower.starts_with("chars/population/bulk/") {
            continue;
        }
        if out.iter().any(|v| v.lightweight.as_deref() == Some(path.as_str())) {
            continue;
        }
        *next_uid += 1;
        out.push(NpcView {
            uid: *next_uid,
            standing: true,
            placed: true,
            prefix: 0,
            modded: !originals.contains(&raw),
            scene: scene_path.to_string(),
            close_up_handle: hex(&raw),
            alias: Some(scene_path.rsplit('/').next().unwrap_or(scene_path).trim_end_matches(".scene_baked").to_string()),
            lightweight: Some(path),
            head: None,
            body: None,
            palette: None,
            atlases: Vec::new(),
            built_in: false,
            alternates: Vec::new(),
        });
    }
    // characters built into the scene: the scene lists the prefabs it was made from by name
    let originals = built_in_characters(original);
    for path in built_in_characters(scene) {
        let baked = format!("{path}_baked");
        if out.iter().any(|v| v.lightweight.as_deref().is_some_and(|l| l.eq_ignore_ascii_case(&baked))) {
            continue;
        }
        *next_uid += 1;
        let name = path.rsplit('/').next().unwrap_or(&path).trim_end_matches(".prefab").to_string();
        let scene_name = scene_path.rsplit('/').next().unwrap_or(scene_path).trim_end_matches(".scene_baked");
        out.push(NpcView {
            uid: *next_uid,
            standing: true,
            placed: true,
            prefix: 0,
            modded: !originals.contains(&path),
            scene: scene_path.to_string(),
            close_up_handle: String::new(),
            alias: Some(format!("{name} ({scene_name})")),
            lightweight: Some(baked),
            head: None,
            body: None,
            palette: None,
            atlases: Vec::new(),
            built_in: true,
            alternates: alternates_of(&path),
        });
    }
    out
}

/// The base character of a variant prefab: the prefab named after its folder.
fn alternates_of(path: &str) -> Vec<String> {
    let mut parts: Vec<&str> = path.split('/').collect();
    let Some(folder) = parts.get(parts.len().wrapping_sub(2)).map(|f| f.to_string()) else { return Vec::new() };
    let base = format!("{folder}.prefab");
    if parts.last() == Some(&base.as_str()) {
        return Vec::new();
    }
    parts.pop();
    vec![format!("{}/{base}_baked", parts.join("/"))]
}

/// The character prefabs a scene was built from, named in its source list: `chars/<kind>/<character>/<file>.prefab`
/// (one folder per character; its `character/` and `abilities/` parts and shared templates are left out). A
/// character's base prefab is left out when a variant of it (`clonetrooper_quest` for `clonetrooper`) is there.
fn built_in_characters(d: &[u8]) -> Vec<String> {
    const SKIP: [&str; 8] =
        ["items", "item_graphs", "weapons", "super_character", "super_character_texture", "templatecharacters", "population", "vehicles"];
    let mut found: Vec<String> = Vec::new();
    let mut from = 0;
    while let Some(at) = find(d, b"chars/", from) {
        from = at + 1;
        if at > 0 && (d[at - 1].is_ascii_alphanumeric() || d[at - 1] == b'_') {
            continue;
        }
        let end = d[at..].iter().position(|&c| c == 0).map(|n| at + n).unwrap_or(d.len()).min(at + 200);
        let Ok(text) = std::str::from_utf8(&d[at..end]) else { continue };
        let path = text.to_ascii_lowercase();
        if !path.ends_with(".prefab") {
            continue;
        }
        let parts: Vec<&str> = path.split('/').collect();
        if parts.len() != 4 || SKIP.contains(&parts[1]) || parts.iter().any(|p| p.is_empty()) {
            continue;
        }
        if !found.contains(&path) {
            found.push(path);
        }
    }
    let all = found.clone();
    found.retain(|p| {
        let stem = p.trim_end_matches(".prefab");
        !all.iter().any(|o| o != p && o.trim_end_matches(".prefab").starts_with(&format!("{stem}_")))
    });
    found
}

/// Every set resource handle in a file: its raw bytes and path.
fn handles_in(d: &[u8], start: &[u8]) -> Vec<(Vec<u8>, String)> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(at) = find(d, start, from) {
        from = at + 1;
        let mut r = Reader { d, p: at };
        if let Some(Handle { path: Some(path), .. }) = r.handle() {
            out.push((d[at..r.p].to_vec(), path));
            from = r.p;
        }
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
    #[test]
    fn a_variant_falls_back_to_its_folders_character() {
        assert_eq!(
            alternates_of("chars/minifig/clonetrooper/clonetrooper_quest.prefab"),
            vec!["chars/minifig/clonetrooper/clonetrooper.prefab_baked".to_string()]
        );
        assert!(alternates_of("chars/minifig/clonetrooper/clonetrooper.prefab").is_empty());
    }

    #[test]
    fn built_in_characters_are_the_character_prefabs_a_scene_names() {
        let mut d = b"x\0chars/minifig/clonetrooper/clonetrooper.prefab\0chars/minifig/clonetrooper/clonetrooper_quest.prefab\0".to_vec();
        d.extend(b"chars/minifig/clonetrooper/character/clonetrooper_character.prefab\0chars/items/blastersmall.prefab\0");
        d.extend(b"chars/minifig/e3po/e3p0_quest.prefab\0chars/templatecharacters/classtemplates/questcharacter.prefab\0");
        assert_eq!(
            built_in_characters(&d),
            vec!["chars/minifig/clonetrooper/clonetrooper_quest.prefab".to_string(), "chars/minifig/e3po/e3p0_quest.prefab".to_string()]
        );
    }

    #[test]
    fn atlas_header_gives_size_and_where_the_picture_starts() {
        // a 256 x 384 BC1 picture with two mip levels after an "RTXT" block: 2 x 3 cells of 128
        let mut t = vec![0, 0, 0, 0];
        t.extend(b"RTXT");
        t.extend([0, 0, 0, 0]);
        for v in [256u32, 384, 0, 2, 0, 1] {
            t.extend(v.to_be_bytes());
        }
        let pictures = mip_bytes(Bc::Bc1, 256, 384) + mip_bytes(Bc::Bc1, 128, 192);
        t.extend(vec![0u8; pictures]);
        let info = texture_info(&t).unwrap();
        assert_eq!((info.w, info.h, info.mips, info.bc, info.data), (256, 384, 2, Bc::Bc1, t.len() - pictures));
        assert_eq!(atlas_cell(&t, 5).unwrap().len(), CELL * CELL * 4);
        assert!(atlas_cell(&t, 6).is_err());
        let painted = paint_cell(&t, 5, &vec![255; CELL * CELL * 4]).unwrap();
        assert_eq!(painted.len(), t.len());
        assert_eq!(atlas_cell(&painted, 5).unwrap()[0..3], [255, 255, 255]);
    }

}
