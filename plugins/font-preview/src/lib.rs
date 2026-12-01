//! refern.font-preview: specimen cards for `.ttf`, `.otf`, `.woff` and
//! `.woff2` fonts. `cfg` is the plugin's settings as JSON; `sampleText`
//! replaces the waterfall pangram.

mod abi;
mod specimen;

use abi::Fail;

/// Larger fonts fall through to the OS preview: the decompressed font, the
/// input (at most 64 MiB) and the card must fit the host's 128 MiB cap.
const MAX_SFNT_BYTES: u64 = 48 << 20;

#[no_mangle]
pub extern "C" fn refern_alloc(len: u32) -> u32 {
    abi::alloc_bytes(len)
}

#[no_mangle]
pub extern "C" fn refern_dealloc(ptr: u32, len: u32) {
    // SAFETY: the ABI requires the host to pass back a pointer and length it
    // got from refern_alloc or a result header, once.
    unsafe { abi::dealloc_bytes(ptr, len) }
}

#[no_mangle]
pub extern "C" fn refern_decode(
    in_ptr: u32,
    in_len: u32,
    max_edge: u32,
    cfg_ptr: u32,
    cfg_len: u32,
) -> u64 {
    // SAFETY: the host wrote both ranges through refern_alloc.
    let (data, cfg) = unsafe { (abi::bytes(in_ptr, in_len), abi::bytes(cfg_ptr, cfg_len)) };
    let sample = std::str::from_utf8(cfg).ok().and_then(sample_text);
    abi::finish(decode(data, abi::max_edge(max_edge), sample.as_deref()))
}

fn decode(data: &[u8], max_edge: u32, sample: Option<&str>) -> Result<abi::Image, Fail> {
    let sfnt;
    let font = match data.get(..4) {
        Some([0, 1, 0, 0] | b"OTTO" | b"true" | b"ttcf") => data,
        Some(b"wOFF") => {
            check_woff1(data)?;
            sfnt = wuff::decompress_woff1(data).map_err(|_| Fail::Corrupt)?;
            &sfnt
        }
        Some(b"wOF2") => {
            if be32(data, 16).ok_or(Fail::Corrupt)? as u64 > MAX_SFNT_BYTES {
                return Err(Fail::Unsupported);
            }
            sfnt = wuff::decompress_woff2(data).map_err(|_| Fail::Corrupt)?;
            &sfnt
        }
        _ => return Err(Fail::Unsupported),
    };
    specimen::render(font, max_edge, sample)
}

/// wuff reserves each WOFF1 table's declared size before inflating it, so a
/// forged size would exhaust memory. Check every table against the file.
fn check_woff1(data: &[u8]) -> Result<(), Fail> {
    let tables = be16(data, 12).ok_or(Fail::Corrupt)? as usize;
    let mut total = 0u64;
    for i in 0..tables {
        let entry = 44 + i * 20;
        let compressed = be32(data, entry + 8).ok_or(Fail::Corrupt)? as u64;
        let original = be32(data, entry + 12).ok_or(Fail::Corrupt)? as u64;
        // zlib inflates at most about 1032 to 1.
        if original > compressed.max(1) * 1032 {
            return Err(Fail::Corrupt);
        }
        total += original;
    }
    if total > MAX_SFNT_BYTES {
        return Err(Fail::Unsupported);
    }
    Ok(())
}

fn be16(data: &[u8], at: usize) -> Option<u16> {
    let b = data.get(at..at + 2)?;
    Some(u16::from_be_bytes([b[0], b[1]]))
}

fn be32(data: &[u8], at: usize) -> Option<u32> {
    let b = data.get(at..at + 4)?;
    Some(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

/// Reads the `sampleText` string of a JSON settings object.
fn sample_text(json: &str) -> Option<String> {
    let rest = &json[json.find("\"sampleText\"")? + 12..];
    let rest = rest
        .trim_start()
        .strip_prefix(':')?
        .trim_start()
        .strip_prefix('"')?;
    let mut out = String::new();
    let mut chars = rest.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                let text = out.trim();
                return (!text.is_empty()).then(|| text.chars().take(200).collect());
            }
            '\\' => match chars.next()? {
                'n' | 'r' | 't' => out.push(' '),
                'u' => {
                    let hex: String = chars.by_ref().take(4).collect();
                    out.push(char::from_u32(u32::from_str_radix(&hex, 16).ok()?).unwrap_or(' '));
                }
                other => out.push(other),
            },
            c => out.push(c),
        }
    }
    None
}
