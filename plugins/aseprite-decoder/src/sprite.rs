//! Aseprite sprites: composites the visible layers of frame 0.
//! Format: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md

use crate::abi::{Fail, Image, FLAG_PIXELATED};

/// A small sprite is scaled up by a whole number so its preview stays crisp,
/// but to at most this edge: compositing costs one step per output pixel and
/// layer, and the host stops a decode after 500 million instructions.
const UPSCALE_EDGE: u32 = 1024;
/// One cel's pixels are decoded at a time, at most this many bytes. With a
/// 64 MiB input and a 64 MiB output this stays inside the 128 MiB memory cap
/// only because the output is at most 4096 x 4096; refuse anything larger.
const MAX_CEL_BYTES: usize = 32 << 20;

const LAYER_VISIBLE: u16 = 1;
const LAYER_BACKGROUND: u16 = 8;
const LAYER_REFERENCE: u16 = 64;

struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Reader { data, pos: 0 }
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], Fail> {
        let end = self.pos.checked_add(n).ok_or(Fail::Corrupt)?;
        let bytes = self.data.get(self.pos..end).ok_or(Fail::Corrupt)?;
        self.pos = end;
        Ok(bytes)
    }

    fn u8(&mut self) -> Result<u8, Fail> {
        Ok(self.take(1)?[0])
    }

    fn u16(&mut self) -> Result<u16, Fail> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn i16(&mut self) -> Result<i16, Fail> {
        Ok(self.u16()? as i16)
    }

    fn u32(&mut self) -> Result<u32, Fail> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn rest(&self) -> &'a [u8] {
        &self.data[self.pos.min(self.data.len())..]
    }
}

struct Layer {
    /// Visible itself and inside visible groups.
    shown: bool,
    flags: u16,
    kind: u16,
    blend: u16,
    opacity: u8,
}

struct Cel<'a> {
    layer: usize,
    x: i32,
    y: i32,
    opacity: u8,
    kind: u16,
    z: i32,
    body: &'a [u8],
}

pub fn decode(data: &[u8], max_edge: u32) -> Result<Image, Fail> {
    let mut header = Reader::new(data);
    header.take(6)?; // file size, magic
    let frames = header.u16()?;
    let canvas_w = header.u16()? as u32;
    let canvas_h = header.u16()? as u32;
    let depth = header.u16()?;
    let flags = header.u32()?;
    header.take(10)?; // speed, two reserved words
    let transparent = header.u8()?;
    header.take(3)?;
    header.take(2)?; // color count
    header.take(128 - header.pos)?;
    if frames == 0 || canvas_w == 0 || canvas_h == 0 {
        return Err(Fail::Corrupt);
    }
    let bpp = match depth {
        32 => 4,
        16 => 2,
        8 => 1,
        _ => return Err(Fail::Corrupt),
    };
    let layer_opacity_valid = flags & 1 != 0;

    // Frame 0 header.
    let frame_bytes = header.u32()? as usize;
    if header.u16()? != 0xF1FA || frame_bytes < 16 {
        return Err(Fail::Corrupt);
    }
    let old_chunks = header.u16()? as u32;
    header.take(4)?; // duration, reserved
    let new_chunks = header.u32()?;
    let chunk_count = if new_chunks == 0 {
        old_chunks
    } else {
        new_chunks
    };
    let frame = data.get(128..128 + frame_bytes).ok_or(Fail::Corrupt)?;

    let mut layers: Vec<Layer> = Vec::new();
    // The shown state of the latest layer at each child level.
    let mut levels: Vec<bool> = Vec::new();
    let mut palette = vec![[0u8, 0, 0, 255]; 256];
    let mut new_palette = false;
    let mut cels: Vec<Cel> = Vec::new();
    let mut pos = 16;
    // Each chunk is at least 6 bytes, so the loop ends with the frame.
    for _ in 0..chunk_count {
        if pos >= frame.len() {
            break;
        }
        let mut chunk = Reader::new(&frame[pos..]);
        let size = chunk.u32()? as usize;
        if size < 6 || size > frame.len() - pos {
            return Err(Fail::Corrupt);
        }
        let kind = chunk.u16()?;
        let mut body = Reader::new(&frame[pos + 6..pos + size]);
        pos += size;
        match kind {
            0x2004 => {
                let layer_flags = body.u16()?;
                let layer_kind = body.u16()?;
                let level = body.u16()? as usize;
                body.take(4)?; // default width and height
                let blend = body.u16()?;
                let opacity = body.u8()?;
                let parent = if level == 0 {
                    true
                } else {
                    levels.get(level - 1).copied().unwrap_or(true)
                };
                let shown = parent && layer_flags & LAYER_VISIBLE != 0;
                levels.truncate(level);
                levels.push(shown);
                layers.push(Layer {
                    shown,
                    flags: layer_flags,
                    kind: layer_kind,
                    blend,
                    opacity,
                });
            }
            0x2019 => {
                body.take(4)?; // palette size
                let first = body.u32()? as usize;
                let last = body.u32()? as usize;
                body.take(8)?;
                if last < first {
                    return Err(Fail::Corrupt);
                }
                for index in first..=last {
                    let entry_flags = body.u16()?;
                    let rgba = body.take(4)?;
                    if entry_flags & 1 != 0 {
                        let name_len = body.u16()? as usize;
                        body.take(name_len)?;
                    }
                    if let Some(slot) = palette.get_mut(index) {
                        *slot = [rgba[0], rgba[1], rgba[2], rgba[3]];
                    }
                }
                new_palette = true;
            }
            // The old palette chunk, written by Aseprite before 1.2 and kept
            // beside the new one for old readers.
            0x0004 if !new_palette => {
                let packets = body.u16()?;
                let mut index = 0usize;
                for _ in 0..packets {
                    index += body.u8()? as usize;
                    let count = match body.u8()? {
                        0 => 256,
                        n => n as usize,
                    };
                    for _ in 0..count {
                        let rgb = body.take(3)?;
                        if let Some(slot) = palette.get_mut(index) {
                            *slot = [rgb[0], rgb[1], rgb[2], 255];
                        }
                        index += 1;
                    }
                }
            }
            0x2005 => {
                let layer = body.u16()? as usize;
                let x = body.i16()? as i32;
                let y = body.i16()? as i32;
                let opacity = body.u8()?;
                let kind = body.u16()?;
                let z = body.i16()? as i32;
                body.take(5)?;
                cels.push(Cel {
                    layer,
                    x,
                    y,
                    opacity,
                    kind,
                    z,
                    body: body.rest(),
                });
            }
            _ => {}
        }
    }
    let (width, height) = preview_size(canvas_w, canvas_h, max_edge);
    let mut rgba = vec![0u8; width as usize * height as usize * 4];
    let mut target = Target {
        rgba: &mut rgba,
        width,
        height,
        canvas_w,
        canvas_h,
    };
    // Aseprite's order: layer index plus z-index, ties broken by z-index.
    cels.sort_by_key(|cel| (cel.layer as i32 + cel.z, cel.z));
    for cel in &cels {
        let Some(layer) = layers.get(cel.layer) else {
            return Err(Fail::Corrupt);
        };
        // Groups hold no pixels. Linked cels in frame 0 have nothing to link
        // to. Tilemap layers (1.3) are not drawn.
        if !layer.shown
            || layer.flags & LAYER_REFERENCE != 0
            || layer.kind != 0
            || cel.kind == 1
            || cel.kind == 3
        {
            continue;
        }
        let mut body = Reader::new(cel.body);
        let w = body.u16()? as usize;
        let h = body.u16()? as usize;
        let need = w * h * bpp;
        if need > MAX_CEL_BYTES {
            return Err(Fail::Unsupported);
        }
        let inflated;
        let pixels: &[u8] = match cel.kind {
            0 => body.take(need)?,
            2 => {
                inflated =
                    miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(body.rest(), need)
                        .map_err(|_| Fail::Corrupt)?;
                inflated.get(..need).ok_or(Fail::Corrupt)?
            }
            _ => return Err(Fail::Corrupt),
        };
        let opacity = if layer_opacity_valid {
            cel.opacity as u32 * layer.opacity as u32 / 255
        } else {
            cel.opacity as u32
        };
        let source = Source {
            pixels,
            w: w as u32,
            h: h as u32,
            bpp,
            palette: &palette,
            transparent: if layer.flags & LAYER_BACKGROUND != 0 {
                None
            } else {
                Some(transparent)
            },
        };
        target.draw(&source, cel.x, cel.y, opacity, layer.blend);
    }

    Ok(Image {
        width,
        height,
        canvas_w,
        canvas_h,
        flags: FLAG_PIXELATED,
        rgba,
    })
}

/// Scales a sprite up by a whole number, or down to fit `max_edge`.
fn preview_size(w: u32, h: u32, max_edge: u32) -> (u32, u32) {
    let long = w.max(h);
    if long <= max_edge {
        let k = (max_edge.min(UPSCALE_EDGE) / long).max(1);
        (w * k, h * k)
    } else {
        let fit = |side: u32| ((side as u64 * max_edge as u64 / long as u64) as u32).max(1);
        (fit(w), fit(h))
    }
}

struct Source<'a> {
    pixels: &'a [u8],
    w: u32,
    h: u32,
    bpp: usize,
    palette: &'a [[u8; 4]],
    transparent: Option<u8>,
}

impl Source<'_> {
    fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let i = (y as usize * self.w as usize + x as usize) * self.bpp;
        match self.bpp {
            4 => [
                self.pixels[i],
                self.pixels[i + 1],
                self.pixels[i + 2],
                self.pixels[i + 3],
            ],
            2 => {
                let v = self.pixels[i];
                [v, v, v, self.pixels[i + 1]]
            }
            _ => {
                let index = self.pixels[i];
                if Some(index) == self.transparent {
                    [0, 0, 0, 0]
                } else {
                    self.palette[index as usize]
                }
            }
        }
    }
}

struct Target<'a> {
    rgba: &'a mut [u8],
    width: u32,
    height: u32,
    canvas_w: u32,
    canvas_h: u32,
}

impl Target<'_> {
    /// Draws a cel with nearest-neighbor sampling, straight at the preview
    /// size, so memory never depends on the canvas size.
    fn draw(&mut self, cel: &Source, x: i32, y: i32, opacity: u32, blend: u16) {
        if opacity == 0 {
            return;
        }
        let (x0, x1) = span(x, cel.w, self.canvas_w, self.width);
        let (y0, y1) = span(y, cel.h, self.canvas_h, self.height);
        for oy in y0..y1 {
            let cy = (oy as u64 * self.canvas_h as u64 / self.height as u64) as i64;
            let sy = (cy - y as i64) as u32;
            for ox in x0..x1 {
                let cx = (ox as u64 * self.canvas_w as u64 / self.width as u64) as i64;
                let sx = (cx - x as i64) as u32;
                let src = cel.pixel(sx, sy);
                let i = (oy as usize * self.width as usize + ox as usize) * 4;
                blend_pixel(&mut self.rgba[i..i + 4], src, opacity, blend);
            }
        }
    }
}

/// The output pixels whose canvas pixel falls in `start..start + len`.
fn span(start: i32, len: u32, canvas: u32, preview: u32) -> (u32, u32) {
    let s = (start as i64).max(0);
    let e = (start as i64 + len as i64).min(canvas as i64);
    if e <= s {
        return (0, 0);
    }
    let (c, p) = (canvas as i64, preview as i64);
    let a = (s * p + c - 1) / c;
    let b = ((e * p + c - 1) / c).min(p);
    (a as u32, b as u32)
}

/// Source-over with Aseprite's blend modes (W3C compositing formulas).
fn blend_pixel(dst: &mut [u8], src: [u8; 4], opacity: u32, mode: u16) {
    let sa = src[3] as u32 * opacity / 255;
    if sa == 0 {
        return;
    }
    let a_s = sa as f32 / 255.0;
    let a_b = dst[3] as f32 / 255.0;
    let cs = [
        src[0] as f32 / 255.0,
        src[1] as f32 / 255.0,
        src[2] as f32 / 255.0,
    ];
    let cb = [
        dst[0] as f32 / 255.0,
        dst[1] as f32 / 255.0,
        dst[2] as f32 / 255.0,
    ];
    let mixed = if a_b > 0.0 && mode != 0 {
        let b = blend_color(cb, cs, mode);
        [0, 1, 2].map(|k| (1.0 - a_b) * cs[k] + a_b * b[k])
    } else {
        cs
    };
    let a_o = a_s + a_b * (1.0 - a_s);
    for k in 0..3 {
        let c = (mixed[k] * a_s + cb[k] * a_b * (1.0 - a_s)) / a_o;
        dst[k] = (c.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    }
    dst[3] = (a_o * 255.0 + 0.5) as u8;
}

fn blend_color(cb: [f32; 3], cs: [f32; 3], mode: u16) -> [f32; 3] {
    match mode {
        12 => set_lum(set_sat(cs, sat(cb)), lum(cb)),
        13 => set_lum(set_sat(cb, sat(cs)), lum(cb)),
        14 => set_lum(cs, lum(cb)),
        15 => set_lum(cb, lum(cs)),
        _ => [0, 1, 2].map(|k| blend_channel(cb[k], cs[k], mode)),
    }
}

fn blend_channel(b: f32, s: f32, mode: u16) -> f32 {
    let hard_light = |b: f32, s: f32| {
        if s <= 0.5 {
            b * 2.0 * s
        } else {
            let s2 = 2.0 * s - 1.0;
            b + s2 - b * s2
        }
    };
    match mode {
        1 => b * s,
        2 => b + s - b * s,
        3 => hard_light(s, b),
        4 => b.min(s),
        5 => b.max(s),
        6 => {
            if b == 0.0 {
                0.0
            } else if s >= 1.0 {
                1.0
            } else {
                (b / (1.0 - s)).min(1.0)
            }
        }
        7 => {
            if b >= 1.0 {
                1.0
            } else if s <= 0.0 {
                0.0
            } else {
                1.0 - ((1.0 - b) / s).min(1.0)
            }
        }
        8 => hard_light(b, s),
        9 => {
            if s <= 0.5 {
                b - (1.0 - 2.0 * s) * b * (1.0 - b)
            } else {
                let d = if b <= 0.25 {
                    ((16.0 * b - 12.0) * b + 4.0) * b
                } else {
                    b.sqrt()
                };
                b + (2.0 * s - 1.0) * (d - b)
            }
        }
        10 => (b - s).abs(),
        11 => b + s - 2.0 * b * s,
        16 => (b + s).min(1.0),
        17 => (b - s).max(0.0),
        18 => {
            if s == 0.0 {
                if b == 0.0 {
                    0.0
                } else {
                    1.0
                }
            } else {
                (b / s).min(1.0)
            }
        }
        _ => s,
    }
}

fn lum(c: [f32; 3]) -> f32 {
    0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

fn set_lum(c: [f32; 3], l: f32) -> [f32; 3] {
    let d = l - lum(c);
    let c = c.map(|v| v + d);
    let l = lum(c);
    let n = c[0].min(c[1]).min(c[2]);
    let x = c[0].max(c[1]).max(c[2]);
    c.map(|v| {
        let mut v = v;
        if n < 0.0 {
            v = l + (v - l) * l / (l - n);
        }
        if x > 1.0 {
            v = l + (v - l) * (1.0 - l) / (x - l);
        }
        v
    })
}

fn sat(c: [f32; 3]) -> f32 {
    c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2])
}

fn set_sat(c: [f32; 3], s: f32) -> [f32; 3] {
    let max = c[0].max(c[1]).max(c[2]);
    let min = c[0].min(c[1]).min(c[2]);
    if max <= min {
        return [0.0; 3];
    }
    c.map(|v| {
        if v == max {
            s
        } else if v == min {
            0.0
        } else {
            (v - min) * s / (max - min)
        }
    })
}
