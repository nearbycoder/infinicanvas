import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { drawingCamera, readCamera, showCamera } from "./viewport";
import { useTheme } from "../theme/ThemeProvider";

type API = ExcalidrawImperativeAPI;
type Pin = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
};
function mapPins(api: API) {
  const elements = api.getSceneElements();
  const labels = new Map(
    elements.flatMap((el) =>
      el.type === "text" && el.containerId
        ? [[el.containerId, el.text] as const]
        : [],
    ),
  );
  const pins: Pin[] = [];
  for (const e of elements) {
    if (e.type === "text" && e.containerId) continue;
    const name =
      labels.get(e.id) ||
      (e.type === "text" ? e.text : (e.type === "frame" && e.name) || e.type);
    pins.push({
      id: e.id,
      x: e.x + e.width / 2,
      y: e.y + e.height / 2,
      w: Math.abs(e.width),
      h: Math.abs(e.height),
      title: name.replace(/\s+/g, " ").trim(),
    });
  }
  return pins;
}

const W = 280,
  H = 108,
  PAD = 11;
function project(pins: Pin[]) {
  let x1 = Infinity,
    x2 = -Infinity,
    y1 = Infinity,
    y2 = -Infinity;
  for (const p of pins) {
    x1 = Math.min(x1, p.x - p.w / 2);
    x2 = Math.max(x2, p.x + p.w / 2);
    y1 = Math.min(y1, p.y - p.h / 2);
    y2 = Math.max(y2, p.y + p.h / 2);
  }
  if (!pins.length) {
    x1 = -500;
    x2 = 500;
    y1 = -250;
    y2 = 250;
  }
  const scale = Math.min(
    (W - 2 * PAD) / Math.max(1, x2 - x1),
    (H - 2 * PAD) / Math.max(1, y2 - y1),
  );
  return { scale, x: x1 / 2 + x2 / 2, y: y1 / 2 + y2 / 2 };
}
function Compass() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m16 8-2.5 5.5L8 16l2.5-5.5Z" strokeLinejoin="round" />
    </svg>
  );
}
function NavigatorPanel({ api, close }: { api: API; close: () => void }) {
  const { palette, resolvedMode } = useTheme();
  const [pins, setPins] = useState(() => mapPins(api));
  const [camera, setCamera] = useState(() => readCamera(api));
  const [x, setX] = useState(() => String(Math.round(camera.x))),
    [y, setY] = useState(() => String(Math.round(camera.y)));
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const map = project(pins);
  const viewport = api.getAppState();
  const filtered = pins.filter((pin) =>
    pin.title.toLowerCase().includes(search.toLowerCase()),
  );
  const start = Math.min(
    page * 5,
    Math.max(0, Math.floor((filtered.length - 1) / 5) * 5),
  );
  const location = (px: number, py: number, zoom = 1) => {
    showCamera(api, { x: px, y: py, zoom });
    close();
  };
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = api.onChange(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        setCamera(readCamera(api));
        setPins(mapPins(api));
      }, 130);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [api]);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!ctx || !element) return;
    const style = getComputedStyle(element);
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = style.getPropertyValue("--ic-muted").trim();
    for (const p of pins) {
      const w = Math.max(4, p.w * map.scale),
        h = Math.max(4, p.h * map.scale);
      ctx.fillRect(
        W / 2 + (p.x - map.x) * map.scale - w / 2,
        H / 2 + (p.y - map.y) * map.scale - h / 2,
        w,
        h,
      );
    }
    const w = (viewport.width * map.scale) / camera.zoom,
      h = (viewport.height * map.scale) / camera.zoom;
    const cx = W / 2 + (camera.x - map.x) * map.scale,
      cy = H / 2 + (camera.y - map.y) * map.scale;
    ctx.strokeStyle = style.getPropertyValue("--ic-accent").trim();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1.5;
    const width = Math.max(6, w),
      height = Math.max(6, h);
    ctx.globalAlpha = 0.12;
    ctx.fillRect(cx - width / 2, cy - height / 2, width, height);
    ctx.globalAlpha = 1;
    ctx.strokeRect(cx - width / 2, cy - height / 2, width, height);
  }, [
    pins,
    camera,
    map.x,
    map.y,
    map.scale,
    viewport.width,
    viewport.height,
    palette.id,
    resolvedMode,
  ]);
  return (
    <div
      className="canvas-navigator-panel"
      role="dialog"
      aria-label="Canvas navigation"
    >
      <div className="canvas-navigator-heading">
        <strong>Canvas navigation</strong>
        <button type="button" onClick={close} aria-label="Close navigation">
          ×
        </button>
      </div>
      <button
        type="button"
        className="canvas-map"
        aria-label="Jump to a location on the overview"
        title="Click a location to go there"
        onClick={(e) => {
          const bounds = e.currentTarget.getBoundingClientRect();
          const px = e.detail
              ? ((e.clientX - bounds.left) * W) / bounds.width
              : W / 2,
            py = e.detail
              ? ((e.clientY - bounds.top) * H) / bounds.height
              : H / 2;
          let targetX = map.x + (px - W / 2) / map.scale,
            targetY = map.y + (py - H / 2) / map.scale,
            best = 8;
          let nearest: Pin | undefined;
          for (const pin of pins) {
            const distance = Math.hypot(
              (targetX - pin.x) * map.scale,
              (targetY - pin.y) * map.scale,
            );
            if (distance < best) {
              best = distance;
              nearest = pin;
            }
          }
          if (nearest) {
            targetX = nearest.x;
            targetY = nearest.y;
          }
          location(targetX, targetY, Math.max(0.5, camera.zoom));
        }}
      >
        <canvas width={W * 2} height={H * 2} ref={canvas} />
      </button>
      <div className="canvas-nav-actions">
        <button
          type="button"
          onClick={() => {
            api.setActiveTool({ type: "hand" });
            close();
          }}
        >
          Pan canvas
        </button>
        <button
          type="button"
          disabled={!pins.length}
          onClick={() => {
            const fit = drawingCamera(api);
            if (fit) showCamera(api, fit);
            close();
          }}
        >
          Fit drawing
        </button>
        <button type="button" onClick={() => location(0, 0)}>
          Go to origin
        </button>
      </div>
      <form
        className="canvas-nav-coords"
        onSubmit={(e) => {
          e.preventDefault();
          if (x.trim() && y.trim()) location(Number(x), Number(y));
        }}
      >
        <label>
          X
          <input
            aria-label="Canvas X coordinate"
            type="number"
            step="any"
            required
            value={x}
            onChange={(e) => setX(e.target.value)}
          />
        </label>
        <label>
          Y
          <input
            aria-label="Canvas Y coordinate"
            type="number"
            step="any"
            required
            value={y}
            onChange={(e) => setY(e.target.value)}
          />
        </label>
        <button type="submit">Go</button>
      </form>
      {pins.length > 0 && (
        <>
          <label className="canvas-nav-search">
            Find an object
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Name or shape"
            />
          </label>
          <ul className="canvas-nav-objects">
            {filtered.slice(start, start + 5).map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => location(p.x, p.y)}>
                  <span>{p.title}</span>
                  <small>
                    {Math.round(p.x)}, {Math.round(p.y)}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          {!filtered.length && <small>No matching objects</small>}
          {filtered.length > 5 && (
            <div className="canvas-nav-pages">
              <button
                type="button"
                disabled={!start}
                onClick={() => setPage(start / 5 - 1)}
              >
                Previous
              </button>
              <small>
                {start + 1}–{Math.min(start + 5, filtered.length)} of{" "}
                {filtered.length}
              </small>
              <button
                type="button"
                disabled={start + 5 >= filtered.length}
                onClick={() => setPage(start / 5 + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
      <small className="canvas-nav-help">
        Drag with Space to pan. Pinch or Ctrl / ⌘ + scroll to zoom.
      </small>
    </div>
  );
}
export default function Navigator({ api }: { api: API }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <div className="canvas-navigator" ref={root}>
      {open && <NavigatorPanel api={api} close={close} />}
      <button
        ref={trigger}
        type="button"
        aria-label="Canvas navigator"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Compass />
        <span>Navigate</span>
      </button>
    </div>
  );
}
