//! refern.aseprite-decoder: previews of `.aseprite` / `.ase` files.
//!
//! An `.ase` file is either an Aseprite sprite (magic `0xA5E0` at offset 4)
//! or an Adobe Swatch Exchange palette (`ASEF` at offset 0). Sprites
//! composite the visible layers of frame 0 and set the `pixelated` flag;
//! palettes render a swatch grid.

mod abi;
mod sprite;
mod swatches;

use abi::Fail;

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
    _cfg_ptr: u32,
    _cfg_len: u32,
) -> u64 {
    // SAFETY: the host wrote `in_len` bytes at `in_ptr` through refern_alloc.
    let data = unsafe { abi::bytes(in_ptr, in_len) };
    let max_edge = abi::max_edge(max_edge);
    abi::finish(if data.get(4..6) == Some(&[0xE0, 0xA5]) {
        sprite::decode(data, max_edge)
    } else if data.starts_with(b"ASEF") {
        swatches::decode(data, max_edge)
    } else {
        Err(Fail::Unsupported)
    })
}
