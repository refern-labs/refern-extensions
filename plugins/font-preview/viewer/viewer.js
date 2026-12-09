"use strict";
// refern.font-preview viewer. Runs in the host's sandboxed plugin
// frame and asks the host for the open file (viewer.readCurrentFile).
// Opened on its own, it offers a file picker instead. The browser
// renders the font through the FontFace API; this page reads the name,
// fvar and cmap tables of TTF, OTF and WOFF files itself. WOFF2 tables
// are Brotli-compressed, which browsers cannot inflate for a page, so
// for WOFF2 the glyph map is found by measuring text instead.

const $ = (id) => document.getElementById(id);
const app = $("app");
const PANGRAM = "The quick brown fox jumps over the lazy dog 0123456789";
const WATERFALL = [12, 14, 16, 18, 24, 28, 36, 44, 56, 72];
// Characters probed when the cmap cannot be read.
const PROBE_RANGES = [
  [0x20, 0x7e],
  [0xa0, 0x17f],
  [0x370, 0x3ff],
  [0x400, 0x4ff],
  [0x2000, 0x206f],
  [0x20a0, 0x20bf],
  [0x2100, 0x215f],
  [0x2190, 0x21ff],
  [0x2200, 0x22ff],
  [0x2500, 0x257f],
  [0x3040, 0x30ff],
];
const MAX_GLYPHS = 3000;

// ---- Host bridge ----

const pending = new Map();
let nextId = 1;
// The host takes calls only after this frame said `refern:ready` and it
// answered with `refern:init` (protocol 1).
let initialized;
const hostReady = new Promise((resolve) => {
  initialized = resolve;
});
if (parent !== window)
  parent.postMessage({ type: "refern:ready", protocol: 1 }, "*");
function rpc(method, params) {
  return hostReady.then(
    () =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        parent.postMessage({ type: "refern:rpc", id, method, params }, "*");
      }),
  );
}
function applyTheme(message) {
  if (message.dataTheme === "dark" || message.dataTheme === "light") {
    document.documentElement.dataset.theme = message.dataTheme;
    document.documentElement.style.colorScheme = message.dataTheme;
  }
  if (message.themeTokens && typeof message.themeTokens === "object")
    for (const [key, value] of Object.entries(message.themeTokens))
      if (key.startsWith("--") && typeof value === "string")
        document.documentElement.style.setProperty(key, value);
}
let paintedSent = false;
function notifyPainted() {
  if (paintedSent || parent === window) return;
  paintedSent = true;
  parent.postMessage({ type: "refern:painted" }, "*");
}
addEventListener("message", (event) => {
  if (event.source !== parent || parent === window) return;
  const message = event.data;
  if (!message || typeof message !== "object") return;
  if (message.type === "refern:init" || message.type === "refern:theme")
    applyTheme(message);
  if (message.type === "refern:init") {
    initialized();
    requestAnimationFrame(() => setTimeout(notifyPainted, 0));
    setTimeout(notifyPainted, 48);
  }
  const call = pending.get(message.id);
  if (
    call &&
    typeof message.type === "string" &&
    message.type.startsWith("refern:rpc")
  ) {
    pending.delete(message.id);
    if (message.error)
      call.reject(new Error(message.error.message ?? message.error));
    else call.resolve(message.result);
  }
});
function toBytes(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value && typeof value === "object")
    return toBytes(value.bytes ?? value.data);
  throw new Error("The host sent no file bytes.");
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 1400);
}
async function copy(text, label) {
  // The sandboxed frame may not allow the Clipboard API; asking it
  // anyway logs a policy error, so check first.
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  try {
    if (policy && !policy.allowsFeature("clipboard-write"))
      throw new Error("blocked");
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  toast(`Copied ${label}`);
}
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child != null));
  return node;
}

// ---- sfnt tables ----

async function inflate(data) {
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// The tables a page can read: name, fvar and cmap. Null for WOFF2.
async function readTables(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(...bytes.subarray(o, o + 4));
  const wanted = new Set(["name", "fvar", "cmap"]);
  const tables = {};
  let signature = tag(0);
  let base = 0;
  if (signature === "ttcf") {
    base = view.getUint32(12);
    signature = tag(base);
  }
  if (signature === "wOFF") {
    for (let i = 0, n = view.getUint16(12); i < n; i++) {
      const o = 44 + i * 20;
      const name = tag(o);
      if (!wanted.has(name)) continue;
      const offset = view.getUint32(o + 4);
      const compressed = view.getUint32(o + 8);
      const length = view.getUint32(o + 12);
      const data = bytes.subarray(offset, offset + compressed);
      tables[name] = compressed < length ? await inflate(data) : data;
    }
    return tables;
  }
  if (signature === "wOF2") return null;
  for (let i = 0, n = view.getUint16(base + 4); i < n; i++) {
    const o = base + 12 + i * 16;
    const name = tag(o);
    if (wanted.has(name)) {
      const offset = view.getUint32(o + 8);
      tables[name] = bytes.subarray(offset, offset + view.getUint32(o + 12));
    }
  }
  return tables;
}

function readNames(table) {
  if (!table) return {};
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2);
  const strings = view.getUint16(4);
  const found = {};
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 12;
    const platform = view.getUint16(o);
    const language = view.getUint16(o + 4);
    const id = view.getUint16(o + 6);
    const length = view.getUint16(o + 8);
    const start = strings + view.getUint16(o + 10);
    let text = "";
    if (platform === 3 || platform === 0) {
      for (let k = 0; k + 1 < length; k += 2)
        text += String.fromCharCode(view.getUint16(start + k));
    } else if (platform === 1) {
      text = String.fromCharCode(...table.subarray(start, start + length));
    } else continue;
    const english =
      (platform === 3 && language === 0x409) ||
      (platform === 1 && language === 0);
    if (!found[id] || english) found[id] = text;
  }
  return found;
}

function readAxes(table, names) {
  if (!table) return [];
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const offset = view.getUint16(4);
  const count = view.getUint16(8);
  const size = view.getUint16(10);
  const fixed = (o) => view.getInt32(o) / 65536;
  return Array.from({ length: count }, (_, i) => {
    const o = offset + i * size;
    const tag = String.fromCharCode(...table.subarray(o, o + 4));
    return {
      tag,
      min: fixed(o + 4),
      value: fixed(o + 8),
      max: fixed(o + 12),
      name: names[view.getUint16(o + 18)] || tag,
    };
  }).filter((axis) => axis.max > axis.min);
}

// Every code point the cmap maps to a glyph (formats 4 and 12).
function readCmap(table) {
  if (!table) return null;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  let best = null;
  for (let i = 0, n = view.getUint16(2); i < n; i++) {
    const o = 4 + i * 8;
    const platform = view.getUint16(o);
    const encoding = view.getUint16(o + 2);
    const offset = view.getUint32(o + 4);
    const format = view.getUint16(offset);
    const unicode =
      platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (unicode && format === 12) best = { format, offset };
    else if (unicode && format === 4 && !best) best = { format, offset };
  }
  if (!best) return null;
  const points = [];
  const o = best.offset;
  if (best.format === 12) {
    for (
      let g = 0, n = view.getUint32(o + 12);
      g < n && points.length < MAX_GLYPHS;
      g++
    ) {
      const start = view.getUint32(o + 16 + g * 12);
      const end = view.getUint32(o + 20 + g * 12);
      for (let c = start; c <= end && points.length < MAX_GLYPHS; c++)
        points.push(c);
    }
  } else {
    const segments = view.getUint16(o + 6) / 2;
    const ends = o + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;
    for (let s = 0; s < segments && points.length < MAX_GLYPHS; s++) {
      const start = view.getUint16(starts + s * 2);
      const end = view.getUint16(ends + s * 2);
      const delta = view.getUint16(deltas + s * 2);
      const rangeOffset = view.getUint16(ranges + s * 2);
      for (
        let c = start;
        c <= end && c !== 0xffff && points.length < MAX_GLYPHS;
        c++
      ) {
        let glyph;
        if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
        else {
          const at = ranges + s * 2 + rangeOffset + (c - start) * 2;
          glyph = at + 1 < table.byteLength ? view.getUint16(at) : 0;
          if (glyph) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph) points.push(c);
      }
    }
  }
  return points;
}

// A character the font has renders the same width whatever the
// fallback font is; a missing one takes the fallback's width.
function probeGlyphs() {
  const canvas = document.createElement("canvas").getContext("2d");
  const width = (text, fallback) => {
    canvas.font = `40px "refern-specimen", ${fallback}`;
    return canvas.measureText(text).width;
  };
  const points = [];
  for (const [start, end] of PROBE_RANGES)
    for (let c = start; c <= end; c++) {
      const text = String.fromCodePoint(c);
      const mono = width(text, "monospace");
      if (
        mono > 0 &&
        mono === width(text, "serif") &&
        mono === width(text, "cursive")
      )
        points.push(c);
    }
  return points;
}

// ---- View ----

async function show(bytes, fileName) {
  let face;
  try {
    face = new FontFace("refern-specimen", bytes);
    await face.load();
    document.fonts.add(face);
  } catch {
    $("status").textContent =
      "This font could not be loaded. It may be damaged.";
    return;
  }
  let tables = null;
  try {
    tables = await readTables(bytes);
  } catch {
    // A damaged table only hides the names, axes and cmap.
  }
  const names = readNames(tables?.name);
  let axes = [];
  let points = null;
  try {
    axes = readAxes(tables?.fvar, names);
    points = readCmap(tables?.cmap);
  } catch {
    points = null;
  }
  points = (points ?? probeGlyphs())
    .filter((c) => c > 0x20 && !(c >= 0x7f && c <= 0xa0))
    .slice(0, MAX_GLYPHS);
  const family =
    names[16] || names[1] || fileName?.replace(/\.[^.]+$/, "") || "Font";
  const style = names[17] || names[2] || "";

  const state = {
    size: 72,
    tracking: 0,
    axes: Object.fromEntries(axes.map((a) => [a.tag, a.value])),
  };
  const text = el("input", {
    type: "text",
    id: "text",
    value: PANGRAM,
    placeholder: "Type to preview",
    "aria-label": "Sample text",
    oninput: () => {
      tester.textContent = text.value || PANGRAM;
      waterfallRows();
    },
  });
  const slider = (label, min, max, stepValue, value, format, onInput) => {
    const output = el("span", { textContent: format(value) });
    const input = el("input", {
      type: "range",
      min,
      max,
      step: stepValue,
      value,
      "aria-label": label,
      oninput: () => {
        output.textContent = format(Number(input.value));
        onInput(Number(input.value));
        apply();
      },
    });
    return el("label", { class: "control" }, label, input, output);
  };
  const tester = el("div", {
    id: "tester",
    class: "specimen",
    contentEditable: "true",
    spellcheck: false,
    textContent: PANGRAM,
    "aria-label": "Type tester",
    oninput: () => {
      text.value = tester.textContent;
      waterfallRows();
    },
  });
  const waterfall = el("div", { class: "waterfall" });
  const glyphs = el("div", { class: "glyphs" });

  function variation() {
    return (
      axes.map((a) => `"${a.tag}" ${state.axes[a.tag]}`).join(", ") || "normal"
    );
  }
  function apply() {
    const settings = variation();
    const tracking = `${state.tracking}em`;
    document.querySelectorAll(".specimen").forEach((node) => {
      node.style.fontVariationSettings = settings;
      node.style.letterSpacing = tracking;
    });
    tester.style.fontSize = `${state.size}px`;
  }
  function waterfallRows() {
    const sample = text.value || PANGRAM;
    waterfall.replaceChildren(
      ...WATERFALL.map((size) =>
        el(
          "div",
          { class: "row" },
          el("span", { class: "size", textContent: `${size}` }),
          el("span", {
            class: "specimen",
            textContent: sample,
            style: `font-size:${size}px`,
          }),
        ),
      ),
    );
    apply();
  }

  glyphs.append(
    ...points.map((c) => {
      const char = String.fromCodePoint(c);
      const code = `U+${c.toString(16).toUpperCase().padStart(4, "0")}`;
      return el(
        "button",
        {
          class: "glyph",
          title: `${code}. Click to copy.`,
          onclick: () => copy(char, `${char} (${code})`),
        },
        el("span", { class: "char specimen", textContent: char }),
        el("span", { class: "code", textContent: code }),
      );
    }),
  );

  const format =
    {
      wOFF: "WOFF",
      wOF2: "WOFF2",
      OTTO: "OpenType (CFF)",
      ttcf: "Collection",
    }[String.fromCharCode(...bytes.subarray(0, 4))] ?? "TrueType";
  document.body.replaceChildren(
    el(
      "header",
      {},
      el(
        "div",
        { class: "title" },
        el("strong", { textContent: family }),
        el("div", {
          class: "muted",
          textContent: [style, format].filter(Boolean).join(" · "),
        }),
      ),
      text,
      slider(
        "Size",
        12,
        200,
        1,
        state.size,
        (v) => `${v}px`,
        (v) => (state.size = v),
      ),
      slider(
        "Tracking",
        -0.1,
        0.3,
        0.005,
        0,
        (v) => `${v.toFixed(3)}em`,
        (v) => (state.tracking = v),
      ),
      ...axes.map((axis) =>
        slider(
          axis.name,
          axis.min,
          axis.max,
          axis.max - axis.min > 10 ? 1 : 0.01,
          axis.value,
          (v) => `${+v.toFixed(2)}`,
          (v) => (state.axes[axis.tag] = v),
        ),
      ),
    ),
    el("section", {}, el("h2", { textContent: "Type tester" }), tester),
    el("section", {}, el("h2", { textContent: "Waterfall" }), waterfall),
    el(
      "section",
      {},
      el("h2", {
        textContent: `Glyphs (${points.length}${points.length === MAX_GLYPHS ? "+" : ""})`,
      }),
      glyphs,
    ),
    $("toast"),
  );
  waterfallRows();
}

// ---- Start ----

function offerPicker(reason) {
  $("status").textContent = reason;
  $("pick").hidden = false;
}
$("file").addEventListener("change", async () => {
  const file = $("file").files[0];
  if (file) show(new Uint8Array(await file.arrayBuffer()), file.name);
});
if (parent === window) offerPicker("No host app.");
else {
  // A sleeping or busy drive (a USB hard disk) can take several seconds
  // to send the file. Say so, and wait as long as the SDK does (60 s).
  const slow = setTimeout(
    () => ($("status").textContent = "Still reading the file..."),
    5000,
  );
  const timeout = setTimeout(
    () => offerPicker("The app did not send the file."),
    60_000,
  );
  rpc("viewer.readCurrentFile", {})
    .then((result) => {
      clearTimeout(slow);
      clearTimeout(timeout);
      show(toBytes(result), result?.name);
    })
    .catch((error) => {
      clearTimeout(slow);
      clearTimeout(timeout);
      offerPicker(error.message);
    });
}
