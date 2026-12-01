//! Lays out and draws the specimen card in the font itself.

use ab_glyph::{Font, FontRef, GlyphId, PxScale, ScaleFont};

use crate::abi::{Fail, Image};

/// The card is laid out 1600 units wide and scaled to fit `max_edge`.
const CARD_W: f32 = 1600.0;
const MARGIN: f32 = 72.0;
const PAPER: [u8; 3] = [0xF7, 0xF6, 0xF2];
const INK: [u8; 3] = [0x1C, 0x1B, 0x19];
const MUTED: [u8; 3] = [0x7A, 0x77, 0x70];
const RULE: [u8; 3] = [0xDD, 0xDA, 0xD2];
const WATERFALL: [f32; 3] = [44.0, 28.0, 18.0];

/// Scripts tried in order; the first one the font fully covers is shown.
/// Each is a hero sample and a pangram.
const SCRIPTS: [(&str, &str); 6] = [
    (
        "Aa Bb Cc",
        "The quick brown fox jumps over the lazy dog 0123456789",
    ),
    (
        "Аа Бб Вв",
        "Съешь же ещё этих мягких французских булок 0123456789",
    ),
    ("Αα Ββ Γγ", "Ξεσκεπάζω την ψυχοφθόρα βδελυγμία 0123456789"),
    (
        "あア永",
        "いろはにほへと ちりぬるを わかよたれそ つねならむ",
    ),
    ("永和九年", "永和九年歲在癸丑暮春之初會于會稽山陰之蘭亭"),
    ("가나다", "다람쥐 헌 쳇바퀴에 타고파 0123456789"),
];
const LATIN_ROWS: [&str; 3] = [
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "abcdefghijklmnopqrstuvwxyz",
    "0123456789 &@?!%$€£(){}[]",
];

struct Sample {
    hero: String,
    pangram: String,
    rows: Vec<String>,
}

pub fn render(data: &[u8], max_edge: u32, sample_text: Option<&str>) -> Result<Image, Fail> {
    let font = FontRef::try_from_slice(data).map_err(|_| Fail::Corrupt)?;
    let face = ttf_parser::Face::parse(data, 0).map_err(|_| Fail::Corrupt)?;
    let family = name(&face, &[16, 1]).unwrap_or_default();
    let style = name(&face, &[17, 2]).unwrap_or_default();
    let mut sample = pick_sample(&font).ok_or(Fail::Corrupt)?;
    if let Some(text) = sample_text {
        sample.pangram = text.to_string();
    }
    let subtitle = format!("{style}  {} glyphs", font.glyph_count());

    // The rows, top to bottom: (text, size, color, space after).
    let mut rows: Vec<(&str, f32, [u8; 3], f32)> = vec![
        (&family, 56.0, INK, 4.0),
        (&subtitle, 24.0, MUTED, 56.0),
        (&sample.hero, 180.0, INK, 28.0),
    ];
    for size in WATERFALL {
        rows.push((&sample.pangram, size, INK, 14.0));
    }
    let rule_after = [1usize, rows.len() - 1];
    if let Some(last) = rows.last_mut() {
        last.3 = 56.0;
    }
    for row in &sample.rows {
        rows.push((row, 34.0, INK, 10.0));
    }

    let em = font.units_per_em().ok_or(Fail::Corrupt)?;
    let unscaled = font.height_unscaled();
    if !(em > 0.0 && unscaled > 0.0) {
        return Err(Fail::Corrupt);
    }
    // A size in CSS pixels (the em) to ab_glyph's scale (ascent to descent).
    let scale_for = |size: f32| PxScale::from(size * unscaled / em);
    let line = |size: f32| {
        let scaled = font.as_scaled(scale_for(size));
        let natural = scaled.ascent() - scaled.descent() + scaled.line_gap();
        (
            natural.clamp(size, size * 2.0),
            scaled.ascent().clamp(0.0, size * 2.0),
        )
    };
    let content: f32 = rows.iter().map(|row| line(row.1).0 + row.3).sum();
    let card_h = (MARGIN * 2.0 + content).min(CARD_W);
    let s = (max_edge as f32 / CARD_W.max(card_h)).min(1.0);
    let width = ((CARD_W * s).round() as u32).max(1);
    let height = ((card_h * s).round() as u32).max(1);

    let mut canvas = Canvas {
        rgba: Vec::with_capacity(width as usize * height as usize * 4),
        width,
        height,
        drawn: 0,
    };
    for _ in 0..width * height {
        canvas
            .rgba
            .extend_from_slice(&[PAPER[0], PAPER[1], PAPER[2], 255]);
    }
    let mut top = MARGIN;
    for (i, &(text, size, color, after)) in rows.iter().enumerate() {
        let (height, ascent) = line(size);
        canvas.text(
            &font,
            text,
            scale_for(size * s),
            MARGIN * s,
            (top + ascent) * s,
            color,
        );
        top += height + after;
        if rule_after.contains(&i) {
            let y = (top - after / 2.0) * s;
            canvas.fill(
                MARGIN * s,
                y,
                (CARD_W - MARGIN) * s,
                y + s.max(1.0) * 2.0,
                RULE,
            );
        }
    }
    if canvas.drawn == 0 {
        return Err(Fail::Corrupt);
    }
    Ok(Image {
        width,
        height,
        canvas_w: width,
        canvas_h: height,
        flags: 0,
        rgba: canvas.rgba,
    })
}

fn covers(font: &FontRef, text: &str) -> bool {
    text.chars()
        .all(|c| c.is_whitespace() || font.glyph_id(c) != GlyphId(0))
}

/// The first script the font covers, else characters from its own cmap.
fn pick_sample(font: &FontRef) -> Option<Sample> {
    let latin = LATIN_ROWS.iter().all(|row| covers(font, row));
    for (hero, pangram) in SCRIPTS {
        if covers(font, hero) && covers(font, pangram) {
            return Some(Sample {
                hero: hero.to_string(),
                pangram: pangram.to_string(),
                rows: if latin {
                    LATIN_ROWS.iter().map(|row| row.to_string()).collect()
                } else {
                    cmap_rows(font, 0)
                },
            });
        }
    }
    let mut chars: Vec<char> = font
        .codepoint_ids()
        .filter(|&(id, c)| id != GlyphId(0) && !c.is_control() && !c.is_whitespace())
        .map(|(_, c)| c)
        .take(4096)
        .collect();
    chars.sort_unstable();
    chars.dedup();
    if chars.is_empty() {
        return None;
    }
    Some(Sample {
        hero: chars.iter().take(3).collect(),
        pangram: chars.iter().take(48).collect(),
        rows: cmap_rows(font, 48),
    })
}

/// Three rows of the font's own characters, after the first `skip`.
fn cmap_rows(font: &FontRef, skip: usize) -> Vec<String> {
    let mut chars: Vec<char> = font
        .codepoint_ids()
        .filter(|&(id, c)| {
            id != GlyphId(0) && !c.is_control() && !c.is_whitespace() && !c.is_ascii()
        })
        .map(|(_, c)| c)
        .take(4096)
        .collect();
    chars.sort_unstable();
    chars.dedup();
    let rest: Vec<char> = chars.into_iter().skip(skip).take(120).collect();
    rest.chunks(40).map(|row| row.iter().collect()).collect()
}

/// The first readable name with one of `ids`, English first.
fn name(face: &ttf_parser::Face, ids: &[u16]) -> Option<String> {
    for &id in ids {
        let names: Vec<_> = face
            .names()
            .into_iter()
            .filter(|n| n.name_id == id)
            .collect();
        let english = names
            .iter()
            .filter(|n| n.language() == ttf_parser::Language::English_UnitedStates)
            .find_map(|n| n.to_string());
        if let Some(found) = english.or_else(|| names.iter().find_map(|n| n.to_string())) {
            let found: String = found.chars().filter(|c| !c.is_control()).take(80).collect();
            if !found.trim().is_empty() {
                return Some(found);
            }
        }
    }
    None
}

struct Canvas {
    rgba: Vec<u8>,
    width: u32,
    height: u32,
    /// Glyphs drawn; a card with none means the font is unreadable.
    drawn: usize,
}

impl Canvas {
    fn blend(&mut self, x: u32, y: u32, color: [u8; 3], cover: f32) {
        if x >= self.width || y >= self.height || cover.is_nan() || cover <= 0.0 {
            return;
        }
        let t = cover.min(1.0);
        let i = (y as usize * self.width as usize + x as usize) * 4;
        for (channel, &ink) in self.rgba[i..i + 3].iter_mut().zip(color.iter()) {
            let d = *channel as f32;
            *channel = (d + (ink as f32 - d) * t + 0.5) as u8;
        }
    }

    fn fill(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, color: [u8; 3]) {
        for y in y0.max(0.0) as u32..(y1.ceil().max(0.0) as u32).min(self.height) {
            for x in x0.max(0.0) as u32..(x1.ceil().max(0.0) as u32).min(self.width) {
                self.blend(x, y, color, 1.0);
            }
        }
    }

    /// Draws one line from `x`, stopping at the right margin. Characters the
    /// font has no glyph for are left out.
    fn text(
        &mut self,
        font: &FontRef,
        text: &str,
        scale: PxScale,
        x: f32,
        baseline: f32,
        color: [u8; 3],
    ) {
        let scaled = font.as_scaled(scale);
        let right = self.width as f32 - x;
        // A glyph far larger than its size is broken; drawing it would
        // reserve memory for its whole box.
        let limit = scale.y * 4.0;
        let mut pen = x;
        let mut previous: Option<GlyphId> = None;
        for c in text.chars() {
            let id = font.glyph_id(c);
            if id == GlyphId(0) {
                previous = None;
                continue;
            }
            if let Some(prev) = previous {
                pen += scaled.kern(prev, id);
            }
            let advance = scaled.h_advance(id);
            // NaN metrics from a broken font end the line too.
            let end = pen + advance;
            if end.is_nan() || end > right {
                break;
            }
            let glyph = id.with_scale_and_position(scale, ab_glyph::point(pen, baseline));
            if let Some(outline) = font.outline_glyph(glyph) {
                let bounds = outline.px_bounds();
                if bounds.width() <= limit && bounds.height() <= limit {
                    let (left, top) = (bounds.min.x, bounds.min.y);
                    outline.draw(|gx, gy, cover| {
                        let (px, py) = (left + gx as f32, top + gy as f32);
                        if px >= 0.0 && py >= 0.0 {
                            self.blend(px as u32, py as u32, color, cover);
                        }
                    });
                    self.drawn += 1;
                }
            }
            pen += advance;
            previous = Some(id);
        }
    }
}
