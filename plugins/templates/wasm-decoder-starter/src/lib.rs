//! A refern format decoder (Tier 3): previews of QOI images (`.qoi`).
//!
//! refern runs this module in Wasmtime with no imports at all (no WASI, no
//! file system, no network, no clock), 500,000,000 instructions of fuel and
//! 128 MiB of memory per decode. It gets the file's bytes and returns RGBA
//! pixels. Write your own format in `decode.rs`; `abi.rs` is the contract
//! with the host and stays as it is.

mod abi;
mod decode;

/// The host asks for `len` bytes to write the file (and the settings) into.
#[no_mangle]
pub extern "C" fn refern_alloc(len: u32) -> u32 {
    abi::alloc_bytes(len)
}

/// The host frees what `refern_alloc` or a result header gave it.
#[no_mangle]
pub extern "C" fn refern_dealloc(ptr: u32, len: u32) {
    // SAFETY: the ABI requires the host to pass back a pointer and length it
    // got from refern_alloc or a result header, once.
    unsafe { abi::dealloc_bytes(ptr, len) }
}

/// Decodes the file at `in_ptr..in_ptr + in_len` into a preview whose
/// longest edge is at most `max_edge` (0 means the default, 2560).
/// `cfg_ptr..cfg_ptr + cfg_len` holds this plugin's settings as JSON
/// (`contributes.settings`), or nothing (`cfg_len` 0).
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
    abi::finish(decode::decode(data, abi::max_edge(max_edge)))
}
