// Checks decoder.wasm the way refern runs it, without refern:
//
//   node check-decoder.mjs                          self-test (generated QOI images)
//   node check-decoder.mjs <file> [--out x.png]     decode one file, optionally save the preview
//         [--max-edge 2560]
//
// Like the host, it refuses a module that imports anything, needs the
// exports `memory`, `refern_alloc`, `refern_dealloc` and `refern_decode`,
// gives each decode a fresh instance, and checks the 32-byte result header,
// the status, the preview size (1 to 4096 per edge) and the RGBA length.
// It also fails when memory grows past the host's 128 MiB cap. Node cannot
// count fuel: refern stops a decode after 500,000,000 instructions, so keep
// a large file's decode to about a second here.
//
// The self-test is for QOI. When you change the format, replace `selfTest`
// with files of your format (and broken ones).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";

const dir = path.dirname(fileURLToPath(import.meta.url));
const MAX_MEMORY = 128 * 1024 * 1024;
const MAX_OUTPUT_EDGE = 4096;
const HEADER_LEN = 32;
const STATUS = ["ok", "unsupported", "corrupt"];
const EXPORTS = ["memory", "refern_alloc", "refern_dealloc", "refern_decode"];

const { values, positionals } = parseArgs({
  options: {
    out: { type: "string" },
    "max-edge": { type: "string" },
    wasm: { type: "string" },
  },
  allowPositionals: true,
});

/** Compiles the module and checks its imports and exports. */
async function load(file) {
  const module = await WebAssembly.compile(readFileSync(file));
  const imports = WebAssembly.Module.imports(module);
  if (imports.length > 0)
    throw new Error(
      `The decoder imports ${imports.map((i) => `${i.module}::${i.name}`).join(", ")}; refern refuses any import.`,
    );
  const exports = WebAssembly.Module.exports(module).map((e) => e.name);
  for (const name of EXPORTS)
    if (!exports.includes(name))
      throw new Error(`The decoder does not export ${name}.`);
  return module;
}

/** One decode, as the host runs it. Throws where the host would see a trap. */
async function decode(module, input, maxEdge = 0, cfg = "{}") {
  const instance = await WebAssembly.instantiate(module, {});
  const { memory, refern_alloc: alloc, refern_decode: run } = instance.exports;
  const put = (bytes) => {
    if (bytes.length === 0) return 0;
    const ptr = alloc(bytes.length);
    if (ptr === 0) throw new Error("the decoder could not allocate its input");
    new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
    return ptr;
  };
  const cfgBytes = new TextEncoder().encode(cfg);
  const inPtr = put(input);
  const cfgPtr = put(cfgBytes);
  const packed = run(inPtr, input.length, maxEdge, cfgPtr, cfgBytes.length);
  if (memory.buffer.byteLength > MAX_MEMORY)
    throw new Error(
      `memory grew to ${memory.buffer.byteLength} bytes (refern allows ${MAX_MEMORY})`,
    );
  const headerLen = Number(BigInt.asUintN(64, packed) >> 32n);
  const headerPtr = Number(BigInt.asUintN(64, packed) & 0xffffffffn);
  if (headerLen !== HEADER_LEN)
    throw new Error(`result header of ${headerLen} bytes (needs 32)`);
  const header = new DataView(memory.buffer, headerPtr, HEADER_LEN);
  const [status, width, height, canvasW, canvasH, flags, rgbaPtr, rgbaLen] =
    Array.from({ length: 8 }, (_, i) => header.getUint32(i * 4, true));
  if (status > 2) throw new Error(`unknown status ${status}`);
  if (status !== 0) return { status: STATUS[status] };
  for (const side of [width, height])
    if (side < 1 || side > MAX_OUTPUT_EDGE)
      throw new Error(`preview of ${width}x${height}`);
  if (rgbaLen !== width * height * 4)
    throw new Error(`${rgbaLen} RGBA bytes for ${width}x${height}`);
  if (rgbaPtr + rgbaLen > memory.buffer.byteLength)
    throw new Error("the RGBA buffer is outside memory");
  return {
    status: "ok",
    width,
    height,
    canvas: [canvasW || width, canvasH || height],
    pixelated: (flags & 1) !== 0,
    rgba: new Uint8Array(memory.buffer.slice(rgbaPtr, rgbaPtr + rgbaLen)),
  };
}

// ---- PNG output, to look at a preview ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function png(width, height, rgba) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    rows.set(
      rgba.subarray(y * width * 4, (y + 1) * width * 4),
      y * (width * 4 + 1) + 1,
    );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- The QOI self-test ----

/** A reference QOI encoder (https://qoiformat.org), for test images. */
function encodeQoi(rgba, width, height) {
  const out = [0x71, 0x6f, 0x69, 0x66];
  for (const side of [width, height])
    out.push(
      (side >>> 24) & 255,
      (side >>> 16) & 255,
      (side >>> 8) & 255,
      side & 255,
    );
  out.push(4, 0);
  const index = Array.from({ length: 64 }, () => [0, 0, 0, 0]);
  const same = (a, b) =>
    a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  const wrap = (v) => (v << 24) >> 24;
  let prev = [0, 0, 0, 255];
  let run = 0;
  const count = width * height;
  for (let i = 0; i < count; i++) {
    const px = Array.from(rgba.subarray(i * 4, i * 4 + 4));
    if (same(px, prev)) {
      run++;
      if (run === 62 || i === count - 1) {
        out.push(0xc0 | (run - 1));
        run = 0;
      }
      continue;
    }
    if (run > 0) {
      out.push(0xc0 | (run - 1));
      run = 0;
    }
    const slot = (px[0] * 3 + px[1] * 5 + px[2] * 7 + px[3] * 11) % 64;
    if (same(index[slot], px)) out.push(slot);
    else {
      index[slot] = px;
      if (px[3] === prev[3]) {
        const vr = wrap(px[0] - prev[0]);
        const vg = wrap(px[1] - prev[1]);
        const vb = wrap(px[2] - prev[2]);
        const vgr = vr - vg;
        const vgb = vb - vg;
        if (vr > -3 && vr < 2 && vg > -3 && vg < 2 && vb > -3 && vb < 2)
          out.push(0x40 | ((vr + 2) << 4) | ((vg + 2) << 2) | (vb + 2));
        else if (
          vgr > -9 &&
          vgr < 8 &&
          vg > -33 &&
          vg < 32 &&
          vgb > -9 &&
          vgb < 8
        )
          out.push(0x80 | (vg + 32), ((vgr + 8) << 4) | (vgb + 8));
        else out.push(0xfe, px[0], px[1], px[2]);
      } else out.push(0xff, ...px);
    }
    prev = px;
  }
  out.push(0, 0, 0, 0, 0, 0, 0, 1);
  return Uint8Array.from(out);
}

/** Gradients, a flat band (runs), repeats (index hits) and soft alpha. */
function testImage(width, height) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const band = y > height / 2 && y < height / 2 + 10;
      rgba[i] = band ? 40 : (x * 255) / width;
      rgba[i + 1] = band ? 40 : (y * 255) / height;
      rgba[i + 2] = band ? 40 : (x * 7 + y * 13) % 256;
      rgba[i + 3] = x < width / 8 ? (x * 2) % 256 : 255;
    }
  return rgba;
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ok  ${message}`);
}

async function selfTest(module) {
  const image = testImage(300, 200);
  const qoi = encodeQoi(image, 300, 200);

  const full = await decode(module, qoi);
  expect(full.status === "ok", "decodes a 300x200 QOI image");
  expect(
    full.width === 300 && full.height === 200,
    "keeps its size under max_edge",
  );
  expect(
    Buffer.from(full.rgba).equals(Buffer.from(image)),
    "gives the exact pixels",
  );

  const small = await decode(module, qoi, 64);
  expect(
    small.status === "ok" && small.width === 64 && small.height === 43,
    "fits max_edge 64 (64x43)",
  );
  expect(
    small.canvas[0] === 300 && small.canvas[1] === 200,
    "reports the 300x200 canvas",
  );

  const other = new Uint8Array(readFileSync(path.join(dir, "Cargo.toml")));
  expect(
    (await decode(module, other)).status === "unsupported",
    "answers unsupported for another format",
  );
  expect(
    (await decode(module, new Uint8Array(0))).status === "unsupported",
    "answers unsupported for an empty file",
  );
  const cut = qoi.slice(0, qoi.length / 2);
  expect(
    (await decode(module, cut)).status === "corrupt",
    "answers corrupt for a cut-off file",
  );

  const huge = qoi.slice();
  huge.set([0x7f, 0xff, 0xff, 0xff], 4);
  expect(
    (await decode(module, huge)).status === "unsupported",
    "leaves a too-large image to the OS",
  );

  // Random bytes after a valid header must never trap.
  let seed = 1;
  const random = () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
  for (let round = 0; round < 50; round++) {
    const bytes = qoi.slice();
    for (let i = 14; i < bytes.length; i++)
      if (random() < 16) bytes[i] = random();
    await decode(module, bytes, 128);
  }
  expect(true, "survives 50 damaged files without a trap");
}

const wasm = values.wasm ?? path.join(dir, "decoder.wasm");
const module = await load(wasm);
if (positionals.length === 0) {
  console.log(`Checking ${path.relative(process.cwd(), wasm) || wasm}:`);
  await selfTest(module);
  console.log("The decoder passes.");
} else {
  const maxEdge = Number(values["max-edge"] ?? 2560);
  const result = await decode(
    module,
    new Uint8Array(readFileSync(positionals[0])),
    maxEdge,
  );
  if (result.status !== "ok") console.log(result.status);
  else {
    console.log(
      `ok: ${result.width}x${result.height} preview of a ${result.canvas.join("x")} image${result.pixelated ? ", pixelated" : ""}`,
    );
    if (values.out) {
      writeFileSync(values.out, png(result.width, result.height, result.rgba));
      console.log(`Saved ${values.out}`);
    }
  }
}
