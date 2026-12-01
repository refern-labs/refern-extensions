//! Adobe Swatch Exchange palettes (`ASEF`): renders a grid of the colors.

use crate::abi::{Fail, Image};

/// The plan shows up to 64 swatches (8 x 8); the viewer shows them all.
const MAX_SWATCHES: usize = 64;
const COLUMNS: usize = 8;
// The card layout before it is scaled to fit `max_edge`.
const CELL: f32 = 160.0;
const GAP: f32 = 20.0;
const PAD: f32 = 40.0;
const RADIUS: f32 = 18.0;
const BACKGROUND: [u8; 3] = [0xEC, 0xEB, 0xE7];
/// A faint ring keeps white and background-colored swatches visible.
const RING: [u8; 3] = [0x00, 0x00, 0x00];
const RING_ALPHA: f32 = 0.14;

struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], Fail> {
        let end = self.pos.checked_add(n).ok_or(Fail::Corrupt)?;
        let bytes = self.data.get(self.pos..end).ok_or(Fail::Corrupt)?;
        self.pos = end;
        Ok(bytes)
    }

    fn u16(&mut self) -> Result<u16, Fail> {
        let b = self.take(2)?;
        Ok(u16::from_be_bytes([b[0], b[1]]))
    }

    fn u32(&mut self) -> Result<u32, Fail> {
        let b = self.take(4)?;
        Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f32(&mut self) -> Result<f32, Fail> {
        Ok(f32::from_bits(self.u32()?))
    }
}

pub fn decode(data: &[u8], max_edge: u32) -> Result<Image, Fail> {
    let colors = read(data)?;
    if colors.is_empty() {
        return Err(Fail::Unsupported);
    }
    Ok(render(&colors, max_edge))
}

fn read(data: &[u8]) -> Result<Vec<[u8; 3]>, Fail> {
    let mut r = Reader { data, pos: 4 };
    r.take(4)?; // version
    let blocks = r.u32()?;
    let mut colors = Vec::new();
    // Each block is at least 6 bytes, so a forged count fails at the end of
    // the data.
    for _ in 0..blocks {
        if colors.len() == MAX_SWATCHES {
            break;
        }
        let kind = r.u16()?;
        let len = r.u32()? as usize;
        let mut block = Reader {
            data: r.take(len)?,
            pos: 0,
        };
        if kind != 0x0001 {
            continue; // group start and end
        }
        let name_units = block.u16()? as usize;
        block.take(name_units * 2)?;
        let model = block.take(4)?;
        let rgb = match model {
            b"RGB " => [block.f32()?, block.f32()?, block.f32()?],
            b"CMYK" => {
                let (c, m, y, k) = (block.f32()?, block.f32()?, block.f32()?, block.f32()?);
                [
                    (1.0 - c) * (1.0 - k),
                    (1.0 - m) * (1.0 - k),
                    (1.0 - y) * (1.0 - k),
                ]
            }
            b"Gray" => {
                let v = block.f32()?;
                [v, v, v]
            }
            b"LAB " => lab_to_srgb(block.f32()? * 100.0, block.f32()?, block.f32()?),
            _ => return Err(Fail::Corrupt),
        };
        colors.push(rgb.map(|v| {
            let v = if v.is_finite() {
                v.clamp(0.0, 1.0)
            } else {
                0.0
            };
            (v * 255.0 + 0.5) as u8
        }));
    }
    Ok(colors)
}

/// CIE L*a*b* (D50, as Adobe stores it) to sRGB, each 0..1.
fn lab_to_srgb(l: f32, a: f32, b: f32) -> [f32; 3] {
    let fy = (l + 16.0) / 116.0;
    let fx = fy + a / 500.0;
    let fz = fy - b / 200.0;
    let inv = |t: f32| {
        if t > 6.0 / 29.0 {
            t * t * t
        } else {
            3.0 * (6.0f32 / 29.0).powi(2) * (t - 4.0 / 29.0)
        }
    };
    let (x, y, z) = (0.96422 * inv(fx), inv(fy), 0.82521 * inv(fz));
    // XYZ (D50) to linear sRGB, Bradford-adapted to D65.
    let r = 3.133856 * x - 1.616867 * y - 0.4906146 * z;
    let g = -0.9787684 * x + 1.916142 * y + 0.033454 * z;
    let bl = 0.0719453 * x - 0.2289914 * y + 1.405243 * z;
    [r, g, bl].map(|c| {
        let c = c.clamp(0.0, 1.0);
        if c <= 0.0031308 {
            12.92 * c
        } else {
            1.055 * c.powf(1.0 / 2.4) - 0.055
        }
    })
}

fn render(colors: &[[u8; 3]], max_edge: u32) -> Image {
    let columns = colors.len().min(COLUMNS);
    let rows = colors.len().div_ceil(COLUMNS);
    let card_w = PAD * 2.0 + columns as f32 * CELL + (columns - 1) as f32 * GAP;
    let card_h = PAD * 2.0 + rows as f32 * CELL + (rows - 1) as f32 * GAP;
    let scale = (max_edge as f32 / card_w.max(card_h)).min(1.0);
    let width = ((card_w * scale).round() as u32).max(1);
    let height = ((card_h * scale).round() as u32).max(1);
    let mut rgba = Vec::with_capacity(width as usize * height as usize * 4);
    for _ in 0..width as usize * height as usize {
        rgba.extend_from_slice(&[BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], 255]);
    }
    let (cell, gap, pad, radius) = (CELL * scale, GAP * scale, PAD * scale, RADIUS * scale);
    let ring = scale.max(1.0);
    for (i, color) in colors.iter().enumerate() {
        let left = pad + (i % COLUMNS) as f32 * (cell + gap);
        let top = pad + (i / COLUMNS) as f32 * (cell + gap);
        let x0 = left.floor().max(0.0) as u32;
        let y0 = top.floor().max(0.0) as u32;
        let x1 = ((left + cell).ceil() as u32).min(width);
        let y1 = ((top + cell).ceil() as u32).min(height);
        let half = cell / 2.0;
        for y in y0..y1 {
            for x in x0..x1 {
                // Signed distance to the rounded square, at the pixel center.
                let px = (x as f32 + 0.5 - left - half).abs() - (half - radius);
                let py = (y as f32 + 0.5 - top - half).abs() - (half - radius);
                let outside = (px.max(0.0).powi(2) + py.max(0.0).powi(2)).sqrt();
                let d = outside + px.max(py).min(0.0) - radius;
                let cover = (0.5 - d).clamp(0.0, 1.0);
                if cover == 0.0 {
                    continue;
                }
                let inner = (0.5 - (d + ring)).clamp(0.0, 1.0);
                let i = (y as usize * width as usize + x as usize) * 4;
                for k in 0..3 {
                    let ringed = mix(color[k], RING[k], (1.0 - inner) * RING_ALPHA);
                    rgba[i + k] = mix(rgba[i + k], ringed, cover);
                }
            }
        }
    }
    Image {
        width,
        height,
        canvas_w: width,
        canvas_h: height,
        flags: 0,
        rgba,
    }
}

fn mix(a: u8, b: u8, t: f32) -> u8 {
    (a as f32 + (b as f32 - a as f32) * t + 0.5) as u8
}
