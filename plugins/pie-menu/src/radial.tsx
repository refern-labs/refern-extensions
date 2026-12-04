// The cursor overlay (manifest `overlays` id `radial`, 384x384): eight
// slices around a 24 px cancel center. The host centers this frame on the
// pointer, closes it on Escape or a press outside it, and sends the app's
// key releases as `overlay.keyup`; the frame never has focus.
//
// - Hold, flick, release: the shortcut opened the menu and is still held;
//   moving the pointer toward a slice highlights it, letting go of the key
//   (or of the mouse or pen button the shortcut is bound to) runs it.
// - Tap, then choose: let go in the center and the menu stays; click a
//   slice or press 1 to 8.
import { refern } from "@refern/plugin-sdk";
import { PluginShell, usePluginContext } from "@refern/plugin-sdk/ui";
import { easeOut, transitions } from "@refern/ui/motion";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { describeMacro, runCommand, runMacro } from "./actions.ts";
import { loadConfig, SLICE_COUNT, type Slice, type Slices } from "./config.ts";

const SIZE = 384;
const CENTER = SIZE / 2;
const OUTER = 150;
const INNER = 30;
/** The cancel button: 24 px across. */
const CANCEL_RADIUS = 12;
/** Inside this the pointer chooses nothing (a little more than the button). */
const DEAD_ZONE = 24;
const LABEL_RADIUS = (OUTER + INNER) / 2 + 6;
const STEP = 360 / SLICE_COUNT;
/** The note pill sits just below the ring. */
const NOTE_TOP = CENTER + OUTER + 3;

const polar = (radius: number, degrees: number) => {
  const rad = (degrees * Math.PI) / 180;
  return [CENTER + radius * Math.cos(rad), CENTER + radius * Math.sin(rad)];
};

/** Slice `index` spans STEP degrees centered on its direction (0 = up). */
function slicePath(index: number): string {
  const middle = -90 + index * STEP;
  const gap = 1.2;
  const from = middle - STEP / 2 + gap;
  const to = middle + STEP / 2 - gap;
  const [ax, ay] = polar(OUTER, from);
  const [bx, by] = polar(OUTER, to);
  const [cx, cy] = polar(INNER, to);
  const [dx, dy] = polar(INNER, from);
  return `M${ax},${ay} A${OUTER},${OUTER} 0 0 1 ${bx},${by} L${cx},${cy} A${INNER},${INNER} 0 0 0 ${dx},${dy} Z`;
}

/** The slice the pointer points at, or null inside the dead zone. */
function sliceAt(x: number, y: number): number | null {
  const dx = x - CENTER;
  const dy = y - CENTER;
  if (Math.hypot(dx, dy) < DEAD_ZONE) return null;
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return Math.round((((degrees % 360) + 360) % 360) / STEP) % SLICE_COUNT;
}

const ELLIPSIS = String.fromCharCode(0x2026);
/** The note's widest line: the pill less its rounded ends. */
const NOTE_TEXT_WIDTH = SIZE - 40;
const NOTE_LINE_HEIGHT = 12;

let measure: CanvasRenderingContext2D | null = null;
/** The width of `text` at the note's 10 px, measured (CJK is wider). */
function textWidth(text: string): number {
  measure ??= document.createElement("canvas").getContext("2d");
  if (!measure) return text.length * 5.6;
  measure.font = `10px ${getComputedStyle(document.body).fontFamily}`;
  return measure.measureText(text).width;
}

/**
 * The note in at most two lines that fit the pill, broken at a space when
 * there is one; what does not fit ends in an ellipsis. A host message in
 * another language (German, French) is longer than its English one.
 */
function noteLines(note: string): string[] {
  const lines: string[] = [];
  let rest = note.trim();
  while (rest && lines.length < 2) {
    if (textWidth(rest) <= NOTE_TEXT_WIDTH) {
      lines.push(rest);
      rest = "";
      break;
    }
    let end = rest.length;
    while (end > 1 && textWidth(rest.slice(0, end)) > NOTE_TEXT_WIDTH) end--;
    const space = rest.lastIndexOf(" ", end);
    const cut = space > 0 ? space : end;
    lines.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && textWidth(last + ELLIPSIS) > NOTE_TEXT_WIDTH)
      last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.trimEnd()}${ELLIPSIS}`;
  }
  return lines;
}

const DIGITS = new Set(["1", "2", "3", "4", "5", "6", "7", "8"]);

function subtitle(slice: Slice): string | null {
  if (slice.action.type === "ring") return "More";
  if (slice.action.type === "macro") return describeMacro(slice.action);
  return null;
}

function Radial() {
  const { init, theme } = usePluginContext();
  const reducedMotion = theme?.reducedMotion ?? init.reducedMotion;
  // The frame is a square with a transparent background: a soft, short
  // shadow stays inside it. A light page shows a shadow more, so it is
  // lighter there.
  const shadow =
    (theme?.dataTheme ?? init.dataTheme) === "dark"
      ? "drop-shadow(0 6px 14px rgb(0 0 0 / 0.28))"
      : "drop-shadow(0 4px 12px rgb(0 0 0 / 0.12))";
  const [root, setRoot] = useState<Slices | null>(null);
  /** Nested rings opened, outermost first. */
  const [path, setPath] = useState<Slices[]>([]);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const slices = path.at(-1) ?? root;

  // The latest values for the event handlers below.
  const live = useRef({ slices, highlight, busy });
  live.current = { slices, highlight, busy };

  useEffect(() => {
    void loadConfig().then((config) => setRoot(config.slices));
  }, []);

  const close = () => void refern.ui.closeOverlay().catch(() => {});

  async function activate(index: number) {
    const { slices: current, busy: running } = live.current;
    const slice = current?.[index];
    if (!slice || running) return;
    const { action } = slice;
    if (action.type === "ring") {
      setPath((rings) => [...rings, action.slices]);
      setHighlight(null);
      return;
    }
    setBusy(true);
    if (action.type === "command") {
      const refused = await runCommand(action);
      if (refused !== null) {
        setBusy(false);
        // The host's reason, such as "... cannot run here now."
        setMessage(refused);
        return;
      }
      close();
      return;
    }
    try {
      const outcome = await runMacro(action);
      if (outcome.kind === "noSelection") {
        setBusy(false);
        setMessage("Select items first.");
        return;
      }
      void refern.ui
        .toast({
          message: `${slice.label}: ${outcome.count} item${outcome.count === 1 ? "" : "s"} changed.`,
          kind: "success",
        })
        .catch(() => {});
      close();
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  function back() {
    if (path.length > 0) {
      setPath((rings) => rings.slice(0, -1));
      setHighlight(null);
    } else close();
  }

  useEffect(() => {
    // The app's key releases: the held shortcut, or a number key.
    return refern.on("overlay.keyup", (payload) => {
      const key = (payload as { key?: unknown } | null)?.key;
      if (typeof key !== "string") return;
      if (DIGITS.has(key)) {
        void activate(Number(key) - 1);
        return;
      }
      const { highlight: chosen } = live.current;
      if (chosen !== null) void activate(chosen);
    });
    // `activate` reads only `live`: one listener for the frame's life.
  }, []);

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHighlight(sliceAt(event.clientX - box.left, event.clientY - box.top));
  };

  // The frame is square, the menu round: a press in a corner is a press
  // outside the menu, which closes it as one outside the frame does.
  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left - CENTER;
    const y = event.clientY - box.top - CENTER;
    if (event.button === 0 && Math.hypot(x, y) > OUTER + 4) close();
  };

  // A mouse side button or pen barrel button bound to the shortcut: letting
  // it go over a slice runs that slice (the pointer is over this frame).
  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button === 0) return;
    const { highlight: chosen } = live.current;
    if (chosen !== null) void activate(chosen);
  };

  if (!slices) return null;
  const transition = reducedMotion
    ? "none"
    : `fill ${transitions.instant.duration}s cubic-bezier(${easeOut.join(",")}), opacity ${transitions.instant.duration}s cubic-bezier(${easeOut.join(",")})`;
  const focused = highlight !== null ? slices[highlight] : null;
  const note = message ?? (focused ? subtitle(focused) : null);
  const lines = note ? noteLines(note) : [];
  const noteWidth = Math.min(
    SIZE - 20,
    Math.max(0, ...lines.map(textWidth)) + 20,
  );
  const noteHeight = 16 + (lines.length - 1) * NOTE_LINE_HEIGHT;

  return (
    <svg
      width={SIZE}
      height={SIZE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className="block select-none"
      role="menu"
      aria-label={path.length > 0 ? "Pie Menu ring" : "Pie Menu"}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHighlight(null)}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onContextMenu={(event) => event.preventDefault()}
      data-busy={busy || undefined}
    >
      <circle
        cx={CENTER}
        cy={CENTER}
        r={OUTER + 4}
        className="fill-surface stroke-on-background/10"
        style={{ filter: shadow }}
      />
      {slices.map((slice, index) => {
        const middle = -90 + index * STEP;
        const [lx, ly] = polar(LABEL_RADIUS, middle);
        const [nx, ny] = polar(OUTER - 12, middle);
        const active = highlight === index && slice !== null;
        return (
          <g
            key={index}
            role="menuitem"
            aria-label={slice ? `${index + 1}. ${slice.label}` : undefined}
            aria-disabled={slice ? undefined : true}
            data-slice={index + 1}
            className={slice ? "cursor-pointer" : undefined}
            onClick={() => void activate(index)}
          >
            <path
              d={slicePath(index)}
              className={
                active
                  ? "fill-primary"
                  : slice
                    ? "fill-on-background/[0.06]"
                    : "fill-on-background/[0.02]"
              }
              style={{ transition }}
            />
            <text
              x={nx}
              y={ny}
              textAnchor="middle"
              dominantBaseline="central"
              className={
                active ? "fill-on-primary text-[9px]" : "fill-muted text-[9px]"
              }
            >
              {index + 1}
            </text>
            {slice && (
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="central"
                className={`pointer-events-none text-[11px] font-medium ${
                  active ? "fill-on-primary" : "fill-on-background"
                }`}
              >
                {slice.label.length > 14
                  ? `${slice.label.slice(0, 13)}${ELLIPSIS}`
                  : slice.label}
              </text>
            )}
          </g>
        );
      })}
      <g
        role="button"
        aria-label={path.length > 0 ? "Back" : "Cancel"}
        className="cursor-pointer"
        onClick={back}
      >
        <circle
          cx={CENTER}
          cy={CENTER}
          r={CANCEL_RADIUS}
          className="fill-surface-elevated stroke-on-background/20"
        />
        <path
          d={
            path.length > 0
              ? `M${CENTER + 3},${CENTER - 4} L${CENTER - 2},${CENTER} L${CENTER + 3},${CENTER + 4}`
              : `M${CENTER - 4},${CENTER - 4} L${CENTER + 4},${CENTER + 4} M${CENTER + 4},${CENTER - 4} L${CENTER - 4},${CENTER + 4}`
          }
          className="fill-none stroke-on-background"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </g>
      {lines.length > 0 && (
        <g className="pointer-events-none">
          <rect
            x={CENTER - noteWidth / 2}
            y={NOTE_TOP}
            width={noteWidth}
            height={noteHeight}
            rx={8}
            className="fill-surface-elevated stroke-on-background/10"
          />
          <text
            x={CENTER}
            y={NOTE_TOP + noteHeight / 2}
            textAnchor="middle"
            dominantBaseline="central"
            className={`text-[10px] ${message ? "fill-danger" : "fill-muted"}`}
            role={message ? "alert" : undefined}
          >
            {lines.map((line, index) => (
              <tspan
                key={index}
                x={CENTER}
                dy={
                  index === 0
                    ? (-(lines.length - 1) * NOTE_LINE_HEIGHT) / 2
                    : NOTE_LINE_HEIGHT
                }
              >
                {line}
              </tspan>
            ))}
          </text>
        </g>
      )}
    </svg>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <Radial />
  </PluginShell>,
);
