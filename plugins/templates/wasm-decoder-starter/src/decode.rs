//! The format: QOI, the "Quite OK Image" format (https://qoiformat.org).
//! Replace this file with your own format. Keep these two answers apart:
//!
//! - `Fail::Unsupported`: the bytes are not your format (or too large for
//!   you). refern then tries the operating system's preview.
//! - `Fail::Corrupt`: your format, but the data is broken. refern shows no
//!   preview and keeps an older one.
//!
//! A panic or an out-of-bounds access traps. A trap is also "no preview", and
//! after 5 traps in one preview pass refern skips the plugin until the next
//! pass, so check every length before you index.

use crate::abi::{Fail, Image};

/// refern stops a decode after 500,000,000 WebAssembly instructions of fuel
/// (each `local.get`, add or store counts). Measured with Wasmtime 41, this
/// decoder spends at most about 128 per pixel, and the downscale about 50
/// per source pixel plus 126 per preview pixel. A file whose estimate is
/// over this budget goes to the OS preview instead of running out of fuel:
/// about 3 megapixels at full size, fewer when it needs a downscale.
/// Measure again when you change the code (see the README).
const FUEL_BUDGET: u64 = 400_000_000;
const DECODE_FUEL_PER_PIXEL: u64 = 130;
const DOWNSCALE_FUEL_PER_SOURCE_PIXEL: u64 = 55;
const DOWNSCALE_FUEL_PER_PREVIEW_PIXEL: u64 = 135;

const HEADER_LEN: usize = 14;
const END_MARKER_LEN: usize = 8;

const OP_RGB: u8 = 0xFE;
const OP_RGBA: u8 = 0xFF;

/// Decodes a QOI file into a preview whose longest edge is at most
/// `max_edge`.
pub fn decode(data: &[u8], max_edge: u32) -> Result<Image, Fail> {
    if data.len() < HEADER_LEN + END_MARKER_LEN || &data[..4] != b"qoif" {
        return Err(Fail::Unsupported);
    }
    let width = be32(&data[4..8]);
    let height = be32(&data[8..12]);
    let channels = data[12];
    let colorspace = data[13];
    if width == 0 || height == 0 || !(3..=4).contains(&channels) || colorspace > 1 {
        return Err(Fail::Corrupt);
    }
    let pixels = u64::from(width) * u64::from(height);
    let (preview_w, preview_h) = fit(width, height, max_edge);
    let downscaled = (preview_w, preview_h) != (width, height);
    // Saturating: a forged header can name 4 billion x 4 billion pixels.
    let mut fuel = pixels.saturating_mul(DECODE_FUEL_PER_PIXEL);
    if downscaled {
        let preview = u64::from(preview_w) * u64::from(preview_h);
        fuel = fuel
            .saturating_add(pixels.saturating_mul(DOWNSCALE_FUEL_PER_SOURCE_PIXEL))
            .saturating_add(preview * DOWNSCALE_FUEL_PER_PREVIEW_PIXEL);
    }
    if fuel > FUEL_BUDGET {
        return Err(Fail::Unsupported);
    }
    let rgba = decode_pixels(&data[HEADER_LEN..], pixels as usize)?;
    let rgba = if downscaled {
        downscale(&rgba, width, height, preview_w, preview_h)
    } else {
        rgba
    };
    Ok(Image {
        width: preview_w,
        height: preview_h,
        canvas_w: width,
        canvas_h: height,
        // Set `crate::abi::FLAG_PIXELATED` for pixel art, so refern scales
        // the preview without smoothing.
        flags: 0,
        rgba,
    })
}

fn be32(bytes: &[u8]) -> u32 {
    u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

/// The QOI chunks (after the header) as `count` RGBA pixels. Every read is
/// checked: data that ends early is `Corrupt`, never a trap.
fn decode_pixels(stream: &[u8], count: usize) -> Result<Vec<u8>, Fail> {
    let chunks = &stream[..stream.len() - END_MARKER_LEN];
    // A pixel is one `[u8; 4]` and the channels are plain locals, so each
    // pixel costs few WebAssembly instructions (refern's fuel counts them).
    let mut out = vec![[0u8; 4]; count];
    let mut index = [[0u8; 4]; 64];
    let (mut r, mut g, mut b, mut a) = (0u8, 0u8, 0u8, 255u8);
    let mut at = 0usize;
    let mut filled = 0usize;
    while filled < count {
        let b1 = *chunks.get(at).ok_or(Fail::Corrupt)?;
        at += 1;
        let mut repeat = 1;
        match b1 {
            OP_RGB => {
                let Some(&[nr, ng, nb]) = chunks.get(at..at + 3) else {
                    return Err(Fail::Corrupt);
                };
                (r, g, b) = (nr, ng, nb);
                at += 3;
            }
            OP_RGBA => {
                let Some(&[nr, ng, nb, na]) = chunks.get(at..at + 4) else {
                    return Err(Fail::Corrupt);
                };
                (r, g, b, a) = (nr, ng, nb, na);
                at += 4;
            }
            _ => match b1 >> 6 {
                // QOI_OP_INDEX
                0 => [r, g, b, a] = index[usize::from(b1)],
                // QOI_OP_DIFF
                1 => {
                    r = r.wrapping_add((b1 >> 4) & 3).wrapping_sub(2);
                    g = g.wrapping_add((b1 >> 2) & 3).wrapping_sub(2);
                    b = b.wrapping_add(b1 & 3).wrapping_sub(2);
                }
                // QOI_OP_LUMA
                2 => {
                    let b2 = *chunks.get(at).ok_or(Fail::Corrupt)?;
                    at += 1;
                    let vg = (b1 & 0x3f).wrapping_sub(32);
                    r = r.wrapping_add(vg.wrapping_sub(8).wrapping_add(b2 >> 4));
                    g = g.wrapping_add(vg);
                    b = b.wrapping_add(vg.wrapping_sub(8).wrapping_add(b2 & 0x0f));
                }
                // QOI_OP_RUN: the same pixel 1 to 62 times.
                _ => repeat = usize::from(b1 & 0x3f) + 1,
            },
        }
        let px = [r, g, b, a];
        let hash =
            (usize::from(r) * 3 + usize::from(g) * 5 + usize::from(b) * 7 + usize::from(a) * 11)
                % 64;
        index[hash] = px;
        if repeat == 1 {
            out[filled] = px;
            filled += 1;
        } else {
            let end = (filled + repeat).min(count);
            out[filled..end].fill(px);
            filled = end;
        }
    }
    Ok(out.into_flattened())
}

/// The preview size: the image's own size, or smaller so that its longest
/// edge is `max_edge`.
fn fit(width: u32, height: u32, max_edge: u32) -> (u32, u32) {
    let long = width.max(height);
    if long <= max_edge {
        return (width, height);
    }
    let scale = |side: u32| {
        ((u64::from(side) * u64::from(max_edge) + u64::from(long) / 2) / u64::from(long)).max(1)
            as u32
    };
    (scale(width), scale(height))
}

/// The source pixels `[start, end)` that output pixel `i` covers.
fn span(i: u32, out_len: u32, in_len: u32) -> (usize, usize) {
    let start = u64::from(i) * u64::from(in_len) / u64::from(out_len);
    let end = (u64::from(i) + 1) * u64::from(in_len) / u64::from(out_len);
    (start as usize, end.max(start + 1) as usize)
}

/// A box filter: each preview pixel is the alpha-weighted mean of the source
/// pixels it covers, so transparent pixels do not darken the edges.
fn downscale(src: &[u8], width: u32, height: u32, out_w: u32, out_h: u32) -> Vec<u8> {
    let (pixels, _) = src.as_chunks::<4>();
    let stride = width as usize;
    let columns: Vec<(usize, usize)> = (0..out_w).map(|x| span(x, out_w, width)).collect();
    let mut out = vec![[0u8; 4]; out_w as usize * out_h as usize];
    let mut next = 0;
    for y in 0..out_h {
        let (y0, y1) = span(y, out_h, height);
        for &(x0, x1) in &columns {
            let (mut r, mut g, mut b, mut a) = (0u64, 0u64, 0u64, 0u64);
            for row in y0..y1 {
                for &[pr, pg, pb, pa] in &pixels[row * stride + x0..row * stride + x1] {
                    let alpha = u64::from(pa);
                    r += u64::from(pr) * alpha;
                    g += u64::from(pg) * alpha;
                    b += u64::from(pb) * alpha;
                    a += alpha;
                }
            }
            // All transparent (a == 0): the pixel stays [0, 0, 0, 0].
            if let Some(red) = r.checked_div(a) {
                let covered = ((x1 - x0) * (y1 - y0)) as u64;
                out[next] = [red as u8, (g / a) as u8, (b / a) as u8, (a / covered) as u8];
            }
            next += 1;
        }
    }
    out.into_flattened()
}
