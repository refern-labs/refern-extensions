//! The refern Tier 3 format decoder ABI (`apiVersion: 1`). This is the same
//! code as `plugins/aseprite-decoder/src/abi.rs` in the refern repository;
//! keep it as it is and write your format in `decode.rs`.
//!
//! The host writes the file into memory from `refern_alloc`, calls
//! `refern_decode`, and reads the result header it points to. The returned
//! `u64` packs the header's byte length in the high 32 bits and its address
//! in the low 32 bits. The header lives in static memory and is valid until
//! the next `refern_decode` call. The host frees the RGBA buffer with
//! `refern_dealloc(rgba_ptr, rgba_len)`, or drops the instance.

use std::alloc::{alloc, dealloc, Layout};
use std::ptr::addr_of_mut;

/// Header flag: draw the preview with nearest-neighbor scaling (pixel art).
#[allow(dead_code)]
pub const FLAG_PIXELATED: u32 = 1;
/// The host passes `PREVIEW_MAX_EDGE`; 0 means that default.
const DEFAULT_MAX_EDGE: u32 = 2560;
/// The host refuses larger output: 4096 x 4096 RGBA is its 64 MiB cap.
const MAX_OUTPUT_EDGE: u32 = 4096;

/// A decoded preview: straight (not premultiplied) RGBA, row by row.
pub struct Image {
    pub width: u32,
    pub height: u32,
    /// The file's own size, shown as its dimensions (0 means the preview's).
    pub canvas_w: u32,
    pub canvas_h: u32,
    pub flags: u32,
    pub rgba: Vec<u8>,
}

pub enum Fail {
    /// Not this decoder's format: the host falls through to the OS preview.
    Unsupported,
    /// This decoder's format, but unreadable: the host keeps any old preview.
    Corrupt,
}

/// The 32-byte result header (8 little-endian `u32` fields).
#[repr(C)]
struct Header {
    status: u32,
    preview_w: u32,
    preview_h: u32,
    canvas_w: u32,
    canvas_h: u32,
    flags: u32,
    rgba_ptr: u32,
    rgba_len: u32,
}

static mut HEADER: Header = Header {
    status: 0,
    preview_w: 0,
    preview_h: 0,
    canvas_w: 0,
    canvas_h: 0,
    flags: 0,
    rgba_ptr: 0,
    rgba_len: 0,
};

/// The longest preview edge to produce for the host's `max_edge`.
pub fn max_edge(requested: u32) -> u32 {
    if requested == 0 {
        DEFAULT_MAX_EDGE
    } else {
        requested.min(MAX_OUTPUT_EDGE)
    }
}

/// Returns 0 when `len` is 0 or memory is exhausted.
pub fn alloc_bytes(len: u32) -> u32 {
    match Layout::from_size_align(len as usize, 1) {
        // SAFETY: the layout has a non-zero size.
        Ok(layout) if len > 0 => unsafe { alloc(layout) as u32 },
        _ => 0,
    }
}

/// # Safety
/// `ptr` and `len` must come from `alloc_bytes`, or from an RGBA buffer that
/// `finish` returned, and must not be freed twice.
pub unsafe fn dealloc_bytes(ptr: u32, len: u32) {
    if ptr != 0 && len != 0 {
        dealloc(
            ptr as *mut u8,
            Layout::from_size_align_unchecked(len as usize, 1),
        );
    }
}

/// # Safety
/// `ptr..ptr + len` must be memory the host wrote through `refern_alloc`.
pub unsafe fn bytes<'a>(ptr: u32, len: u32) -> &'a [u8] {
    if ptr == 0 || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr as *const u8, len as usize)
    }
}

/// Stores the result header and returns its packed length and address.
pub fn finish(result: Result<Image, Fail>) -> u64 {
    let header = match result {
        Ok(image) => {
            let rgba_len = image.rgba.len() as u32;
            // A Box<[u8]> of length n has the layout `dealloc_bytes` frees.
            let rgba_ptr = Box::into_raw(image.rgba.into_boxed_slice()) as *mut u8 as u32;
            Header {
                status: 0,
                preview_w: image.width,
                preview_h: image.height,
                canvas_w: image.canvas_w,
                canvas_h: image.canvas_h,
                flags: image.flags,
                rgba_ptr,
                rgba_len,
            }
        }
        Err(fail) => Header {
            status: match fail {
                Fail::Unsupported => 1,
                Fail::Corrupt => 2,
            },
            preview_w: 0,
            preview_h: 0,
            canvas_w: 0,
            canvas_h: 0,
            flags: 0,
            rgba_ptr: 0,
            rgba_len: 0,
        },
    };
    // SAFETY: wasm32-unknown-unknown runs one thread, and the host reads the
    // header only between calls.
    unsafe {
        let slot = addr_of_mut!(HEADER);
        slot.write(header);
        ((std::mem::size_of::<Header>() as u64) << 32) | slot as u32 as u64
    }
}
