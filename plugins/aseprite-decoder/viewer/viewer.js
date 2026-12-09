"use strict";
// refern.aseprite-decoder viewer. Runs in the host's sandboxed plugin
// frame and asks the host for the open file (viewer.readCurrentFile).
// Opened on its own, it offers a file picker instead.

const $ = (id) => document.getElementById(id);
const app = $("app");
const decoder = new TextDecoder();
const BLEND = [
  "source-over",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
  "lighter",
  "source-over",
  "source-over",
];
const BLEND_NAMES = [
  "Normal",
  "Multiply",
  "Screen",
  "Overlay",
  "Darken",
  "Lighten",
  "Color Dodge",
  "Color Burn",
  "Hard Light",
  "Soft Light",
  "Difference",
  "Exclusion",
  "Hue",
  "Saturation",
  "Color",
  "Luminosity",
  "Addition",
  "Subtract",
  "Divide",
];
const CEL_TYPES = ["Raw", "Linked", "Compressed", "Tilemap"];
// One cel's pixels are decoded only up to this size.
const MAX_CEL_BYTES = 64 * 1024 * 1024;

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
async function copy(text) {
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
  toast(`Copied ${text}`);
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

// ---- Aseprite ----
// Format: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md

function parseSprite(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u8 = (o) => view.getUint8(o);
  const u16 = (o) => view.getUint16(o, true);
  const i16 = (o) => view.getInt16(o, true);
  const u32 = (o) => view.getUint32(o, true);
  const string = (o) => decoder.decode(bytes.subarray(o + 2, o + 2 + u16(o)));
  const sprite = {
    width: u16(8),
    height: u16(10),
    depth: u16(12),
    opacityValid: (u32(14) & 1) !== 0,
    transparent: u8(28),
    layers: [],
    frames: [],
    tags: [],
    palette: Array.from({ length: 256 }, () => [0, 0, 0, 255]),
  };
  if (![8, 16, 32].includes(sprite.depth))
    throw new Error(`Unknown color depth ${sprite.depth}.`);
  let newPalette = false;
  let pos = 128;
  const frameCount = u16(6);
  for (let f = 0; f < frameCount; f++) {
    const size = u32(pos);
    if (u16(pos + 4) !== 0xf1fa || size < 16)
      throw new Error(`Frame ${f + 1} is damaged.`);
    const chunks = u32(pos + 12) || u16(pos + 6);
    const frame = { duration: u16(pos + 8) || 100, cels: [] };
    const end = pos + size;
    let at = pos + 16;
    for (let i = 0; i < chunks && at < end; i++) {
      const length = u32(at);
      const type = u16(at + 4);
      const b = at + 6;
      if (length < 6 || at + length > end)
        throw new Error(`Frame ${f + 1} is damaged.`);
      if (type === 0x2004) {
        sprite.layers.push({
          flags: u16(b),
          kind: u16(b + 2),
          level: u16(b + 4),
          blend: u16(b + 10),
          opacity: u8(b + 12),
          name: string(b + 16),
        });
      } else if (type === 0x2005) {
        const cel = {
          layer: u16(b),
          x: i16(b + 2),
          y: i16(b + 4),
          opacity: u8(b + 6),
          type: u16(b + 7),
          z: i16(b + 9),
        };
        if (cel.type === 1) cel.link = u16(b + 16);
        else {
          cel.w = u16(b + 16);
          cel.h = u16(b + 18);
          cel.data = bytes.subarray(b + 20, at + length);
        }
        frame.cels.push(cel);
      } else if (type === 0x2019) {
        const first = u32(b + 4);
        const last = u32(b + 8);
        let o = b + 20;
        for (let index = first; index <= last; index++) {
          const flags = u16(o);
          if (index < 256)
            sprite.palette[index] = [
              u8(o + 2),
              u8(o + 3),
              u8(o + 4),
              u8(o + 5),
            ];
          o += 6;
          if (flags & 1) o += 2 + u16(o);
        }
        newPalette = true;
      } else if (type === 0x0004 && !newPalette) {
        let o = b + 2;
        let index = 0;
        for (let p = u16(b); p > 0; p--) {
          index += u8(o);
          const count = u8(o + 1) || 256;
          o += 2;
          for (let k = 0; k < count; k++, index++, o += 3)
            if (index < 256)
              sprite.palette[index] = [u8(o), u8(o + 1), u8(o + 2), 255];
        }
      } else if (type === 0x2018) {
        let o = b + 10;
        for (let t = u16(b); t > 0; t--) {
          sprite.tags.push({
            from: u16(o),
            to: u16(o + 2),
            direction: u8(o + 4),
            name: string(o + 17),
          });
          o += 17 + 2 + u16(o + 17);
        }
      }
      at += length;
    }
    sprite.frames.push(frame);
    pos = end;
  }
  if (sprite.frames.length === 0) throw new Error("The file has no frames.");
  return sprite;
}

async function inflate(data) {
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// A linked cel shares its source cel: pixels, position and opacity.
function resolve(sprite, cel) {
  return cel.type === 1
    ? sprite.frames[cel.link]?.cels.find(
        (c) => c.layer === cel.layer && c.type !== 1,
      )
    : cel;
}

// Decoded cel images, by "frame:layer".
const images = new Map();
async function celImage(sprite, frameIndex, cel) {
  const key = `${frameIndex}:${cel.layer}`;
  if (images.has(key)) return images.get(key);
  let image = null;
  const source = resolve(sprite, cel);
  const bpp = sprite.depth / 8;
  if (
    source &&
    source.type !== 1 &&
    source.type !== 3 &&
    source.w * source.h > 0 &&
    source.w * source.h * bpp <= MAX_CEL_BYTES
  ) {
    const raw = source.type === 2 ? await inflate(source.data) : source.data;
    const pixels = new ImageData(source.w, source.h);
    const out = pixels.data;
    const background = sprite.layers[cel.layer]?.flags & 8;
    for (
      let i = 0, n = source.w * source.h;
      i < n && i * bpp < raw.length;
      i++
    ) {
      const o = i * 4;
      if (bpp === 4) out.set(raw.subarray(i * 4, i * 4 + 4), o);
      else if (bpp === 2) {
        out[o] = out[o + 1] = out[o + 2] = raw[i * 2];
        out[o + 3] = raw[i * 2 + 1];
      } else if (background || raw[i] !== sprite.transparent) {
        out.set(sprite.palette[raw[i]], o);
      }
    }
    image = await createImageBitmap(pixels);
  }
  images.set(key, image);
  return image;
}

// Visible through every parent group, as toggled by the user.
function shownLayers(sprite, toggles) {
  const levels = [];
  return sprite.layers.map((layer, i) => {
    const parent = layer.level === 0 ? true : (levels[layer.level - 1] ?? true);
    const shown = parent && toggles[i];
    levels.length = layer.level;
    levels.push(shown);
    return shown;
  });
}

function viewSprite(sprite) {
  const state = {
    frame: 0,
    playing: sprite.frames.length > 1,
    tag: -1,
    pingDirection: 1,
    zoom: 0,
    selected: -1,
    toggles: sprite.layers.map((layer) => (layer.flags & 1) !== 0),
  };
  const canvas = el("canvas", {
    width: sprite.width,
    height: sprite.height,
    "aria-label": "Sprite",
  });
  const context = canvas.getContext("2d");
  const stage = el("div", { class: "stage", "data-bg": "checker" }, canvas);
  const frameLabel = el("span", { class: "tnum muted" });
  const slider = el("input", {
    type: "range",
    min: 0,
    max: sprite.frames.length - 1,
    value: 0,
    "aria-label": "Frame",
    oninput: () => {
      state.playing = false;
      state.frame = Number(slider.value);
      update();
    },
  });
  const play = el("button", {
    onclick: () => {
      state.playing = !state.playing;
      update();
      if (state.playing) tick();
    },
  });
  const step = (delta) => () => {
    state.playing = false;
    const [from, to] = range();
    state.frame =
      state.frame + delta > to
        ? from
        : state.frame + delta < from
          ? to
          : state.frame + delta;
    update();
  };
  const tagSelect = el(
    "select",
    {
      "aria-label": "Animation tag",
      onchange: () => {
        state.tag = Number(tagSelect.value);
        state.frame = range()[0];
        state.pingDirection = 1;
        update();
      },
    },
    el("option", { value: -1, textContent: "All frames" }),
    ...sprite.tags.map((tag, i) =>
      el("option", {
        value: i,
        textContent: `${tag.name} (${tag.from + 1}-${tag.to + 1})`,
      }),
    ),
  );
  const zoomSelect = el(
    "select",
    {
      "aria-label": "Zoom",
      onchange: () => {
        state.zoom = Number(zoomSelect.value);
        fit();
      },
    },
    ...[0, 1, 2, 4, 8, 16].map((z) =>
      el("option", { value: z, textContent: z ? `${z}x` : "Fit" }),
    ),
  );
  const bgSelect = el(
    "select",
    {
      "aria-label": "Background",
      onchange: () => (stage.dataset.bg = bgSelect.value),
    },
    ...["checker", "dark", "light"].map((bg) =>
      el("option", {
        value: bg,
        textContent: bg[0].toUpperCase() + bg.slice(1),
      }),
    ),
  );
  const layerList = el("div", {
    role: "listbox",
    "aria-label": "Layers",
  });
  const inspector = el("dl");
  const mode = { 32: "RGBA", 16: "Grayscale", 8: "Indexed" }[sprite.depth];
  const total = sprite.frames.reduce((sum, f) => sum + f.duration, 0);
  app.className = "";
  app.style.cssText = "flex:1;display:flex;flex-direction:column;min-height:0";
  app.replaceChildren(
    el(
      "div",
      { class: "bar" },
      play,
      el("button", {
        onclick: step(-1),
        "aria-label": "Previous frame",
        textContent: "‹",
      }),
      el("button", {
        onclick: step(1),
        "aria-label": "Next frame",
        textContent: "›",
      }),
      slider,
      frameLabel,
      el("span", { class: "grow" }),
      sprite.tags.length ? tagSelect : null,
      zoomSelect,
      bgSelect,
    ),
    el(
      "main",
      {},
      stage,
      el(
        "aside",
        {},
        el("h2", { textContent: "Sprite" }),
        el(
          "dl",
          {},
          el("dt", { textContent: "Size" }),
          el("dd", { textContent: `${sprite.width} × ${sprite.height}` }),
          el("dt", { textContent: "Color" }),
          el("dd", { textContent: mode }),
          el("dt", { textContent: "Frames" }),
          el("dd", {
            textContent: `${sprite.frames.length} (${(total / 1000).toFixed(2)} s)`,
          }),
        ),
        el("h2", { textContent: "Layers" }),
        layerList,
        el("h2", { textContent: "Cel" }),
        inspector,
      ),
    ),
  );

  // Top layer first, as in Aseprite.
  const rows = sprite.layers
    .map((layer, i) => {
      const eye = el("button", {
        class: "eye",
        "aria-label": `Show ${layer.name}`,
        onclick: (event) => {
          event.stopPropagation();
          state.toggles[i] = !state.toggles[i];
          update();
        },
      });
      const row = el(
        "div",
        {
          class: "layer",
          role: "option",
          tabIndex: 0,
          onclick: () => {
            state.selected = i;
            update();
          },
          onkeydown: (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              row.click();
            }
          },
        },
        eye,
        el("span", {
          class: "name",
          textContent: layer.name || `Layer ${i + 1}`,
          style: `padding-left:${layer.level * 12}px`,
        }),
        el("span", {
          class: "muted",
          textContent:
            layer.kind === 1 ? "group" : layer.kind === 2 ? "tilemap" : "",
        }),
      );
      return { row, eye, i };
    })
    .reverse();
  layerList.append(...rows.map((r) => r.row));

  function range() {
    const tag = sprite.tags[state.tag];
    return tag
      ? [
          Math.min(tag.from, sprite.frames.length - 1),
          Math.min(tag.to, sprite.frames.length - 1),
        ]
      : [0, sprite.frames.length - 1];
  }

  function fit() {
    let zoom = state.zoom;
    if (!zoom) {
      const box = stage.getBoundingClientRect();
      const scale = Math.min(
        (box.width - 48) / sprite.width,
        (box.height - 48) / sprite.height,
      );
      zoom = scale >= 1 ? Math.floor(scale) : Math.max(scale, 0.05);
    }
    canvas.style.width = `${sprite.width * zoom}px`;
    canvas.style.height = `${sprite.height * zoom}px`;
  }

  let drawing = 0;
  async function draw() {
    const ticket = ++drawing;
    const frame = sprite.frames[state.frame];
    const shown = shownLayers(sprite, state.toggles);
    const cels = [...frame.cels].sort(
      (a, b) => a.layer + a.z - (b.layer + b.z) || a.z - b.z,
    );
    const layers = [];
    for (const cel of cels) {
      const layer = sprite.layers[cel.layer];
      if (!layer || !shown[cel.layer] || layer.kind !== 0 || layer.flags & 64)
        continue;
      const source = resolve(sprite, cel);
      if (!source) continue;
      layers.push({
        cel: source,
        layer,
        image: await celImage(sprite, state.frame, cel),
      });
    }
    if (ticket !== drawing) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    for (const { cel, layer, image } of layers) {
      if (!image) continue;
      context.globalAlpha =
        (cel.opacity / 255) * (sprite.opacityValid ? layer.opacity / 255 : 1);
      context.globalCompositeOperation = BLEND[layer.blend] ?? "source-over";
      context.drawImage(image, cel.x, cel.y);
    }
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  }

  function inspect() {
    const layer = sprite.layers[state.selected];
    const own = sprite.frames[state.frame].cels.find(
      (c) => c.layer === state.selected,
    );
    const source = own && resolve(sprite, own);
    const cel =
      own && source ? { ...source, type: own.type, link: own.link } : own;
    const pairs = !layer
      ? [["", "Select a layer."]]
      : [
          ["Layer", layer.name],
          ["Blend", BLEND_NAMES[layer.blend] ?? `Mode ${layer.blend}`],
          ["Opacity", `${Math.round((layer.opacity / 255) * 100)}%`],
          ...(cel
            ? [
                [
                  "Type",
                  cel.type === 1
                    ? `Linked to frame ${cel.link + 1}`
                    : (CEL_TYPES[cel.type] ?? cel.type),
                ],
                ["Position", `${cel.x}, ${cel.y}`],
                ...(cel.w != null ? [["Size", `${cel.w} × ${cel.h}`]] : []),
                ["Cel opacity", `${Math.round((cel.opacity / 255) * 100)}%`],
                ["Z-index", String(cel.z)],
              ]
            : [["Cel", "None in this frame"]]),
        ];
    inspector.replaceChildren(
      ...pairs.flatMap(([term, value]) => [
        el("dt", { textContent: term }),
        el("dd", { textContent: value }),
      ]),
    );
  }

  function update() {
    slider.value = state.frame;
    frameLabel.textContent = `Frame ${state.frame + 1} / ${sprite.frames.length}`;
    play.textContent = state.playing ? "Pause" : "Play";
    play.disabled = sprite.frames.length < 2;
    for (const { row, eye, i } of rows) {
      row.setAttribute("aria-selected", String(i === state.selected));
      eye.setAttribute("aria-pressed", String(state.toggles[i]));
      eye.textContent = state.toggles[i] ? "●" : "○";
    }
    inspect();
    draw();
  }

  let timer;
  function tick() {
    clearTimeout(timer);
    if (!state.playing) return;
    timer = setTimeout(() => {
      if (!state.playing) return;
      const [from, to] = range();
      const tag = sprite.tags[state.tag];
      const direction = tag?.direction ?? 0;
      if (direction >= 2) {
        let next = state.frame + state.pingDirection;
        if (next > to || next < from) {
          state.pingDirection *= -1;
          next = state.frame + state.pingDirection;
        }
        state.frame = Math.min(to, Math.max(from, next));
      } else if (direction === 1) {
        state.frame = state.frame - 1 < from ? to : state.frame - 1;
      } else {
        state.frame = state.frame + 1 > to ? from : state.frame + 1;
      }
      update();
      tick();
    }, sprite.frames[state.frame].duration);
  }

  if (matchMedia("(prefers-reduced-motion: reduce)").matches)
    state.playing = false;
  new ResizeObserver(fit).observe(stage);
  update();
  tick();
}

// ---- Adobe Swatch Exchange ----

function parseSwatches(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(8);
  const groups = [{ name: "", colors: [] }];
  let o = 12;
  for (let i = 0; i < count; i++) {
    const type = view.getUint16(o);
    const length = view.getUint32(o + 2);
    const b = o + 6;
    if (b + length > bytes.length) throw new Error("The file is damaged.");
    let name = "";
    let p = b;
    if (type === 0x0001 || type === 0xc001) {
      const units = view.getUint16(p);
      for (let k = 0; k < units; k++) {
        const unit = view.getUint16(p + 2 + k * 2);
        if (unit) name += String.fromCharCode(unit);
      }
      p += 2 + units * 2;
    }
    if (type === 0xc001) groups.push({ name, colors: [] });
    else if (type === 0xc002) groups.push({ name: "", colors: [] });
    else if (type === 0x0001) {
      const model = decoder.decode(bytes.subarray(p, p + 4)).trim();
      const n = { RGB: 3, CMYK: 4, LAB: 3, Gray: 1 }[model];
      if (!n) throw new Error(`Unknown color model ${model}.`);
      const values = Array.from({ length: n }, (_, k) =>
        view.getFloat32(p + 4 + k * 4),
      );
      groups
        .at(-1)
        .colors.push({ name, model, values, rgb: toRgb(model, values) });
    }
    o = b + length;
  }
  return groups.filter((group) => group.colors.length);
}

function toRgb(model, v) {
  let rgb;
  if (model === "RGB") rgb = v;
  else if (model === "CMYK")
    rgb = [0, 1, 2].map((k) => (1 - v[k]) * (1 - v[3]));
  else if (model === "Gray") rgb = [v[0], v[0], v[0]];
  else {
    // L*a*b* (D50) to sRGB.
    const fy = (v[0] * 100 + 16) / 116;
    const f = (t) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
    const x = 0.96422 * f(fy + v[1] / 500);
    const y = f(fy);
    const z = 0.82521 * f(fy - v[2] / 200);
    rgb = [
      3.1338561 * x - 1.6168667 * y - 0.4906146 * z,
      -0.9787684 * x + 1.9161415 * y + 0.033454 * z,
      0.0719453 * x - 0.2289914 * y + 1.4052427 * z,
    ].map((c) => {
      c = Math.min(1, Math.max(0, c));
      return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    });
  }
  return rgb.map((c) => Math.round(Math.min(1, Math.max(0, c || 0)) * 255));
}

function viewSwatches(groups) {
  const hex = (rgb) =>
    "#" +
    rgb
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  const total = groups.reduce((n, g) => n + g.colors.length, 0);
  app.className = "";
  app.style.cssText = "flex:1;display:flex;flex-direction:column;min-height:0";
  app.replaceChildren(
    el(
      "div",
      { class: "bar" },
      el("strong", { textContent: "Swatches" }),
      el("span", {
        class: "muted",
        textContent: `${total} ${total === 1 ? "color" : "colors"}. Click a color to copy its hex value.`,
      }),
    ),
    el(
      "div",
      { class: "swatches" },
      ...groups.flatMap((group) => [
        group.name ? el("h3", { textContent: group.name }) : null,
        el(
          "div",
          { class: "grid" },
          ...group.colors.map((color) => {
            const value = hex(color.rgb);
            return el(
              "button",
              {
                class: "swatch",
                title: `${color.model} ${color.values.map((v) => +v.toFixed(3)).join(", ")}`,
                onclick: () => copy(value),
              },
              el("div", { class: "chip", style: `background:${value}` }),
              el(
                "div",
                { class: "meta" },
                el("div", { textContent: color.name || "Untitled" }),
                el("div", {
                  class: "hex muted",
                  textContent: `${value} · ${color.model}`,
                }),
              ),
            );
          }),
        ),
      ]),
    ),
  );
}

// ---- Start ----

async function show(bytes) {
  try {
    if (bytes.length >= 6 && bytes[4] === 0xe0 && bytes[5] === 0xa5)
      viewSprite(parseSprite(bytes));
    else if (decoder.decode(bytes.subarray(0, 4)) === "ASEF")
      viewSwatches(parseSwatches(bytes));
    else
      throw new Error("This is not an Aseprite or Adobe Swatch Exchange file.");
  } catch (error) {
    const message =
      error instanceof RangeError
        ? "The file is damaged or cut short."
        : error.message;
    $("status").textContent = message;
  }
}

function offerPicker(reason) {
  $("status").textContent = reason;
  $("pick").hidden = false;
}
$("file").addEventListener("change", async () => {
  const file = $("file").files[0];
  if (file) show(new Uint8Array(await file.arrayBuffer()));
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
      show(toBytes(result));
    })
    .catch((error) => {
      clearTimeout(slow);
      clearTimeout(timeout);
      offerPicker(error.message);
    });
}
