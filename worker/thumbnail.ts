import { record } from "./scene";

type Point = [number, number];
type Bounds = { left: number; top: number; right: number; bottom: number };
type Shape = { markup: string; bounds: Bounds };

const headers = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
};

function number(
  value: unknown,
  fallback = 0,
  min = -100_000_000,
  max = 100_000_000,
) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

function paint(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  if (value === "transparent") return "none";
  if (/^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value)) return value;
  if (
    [
      "black",
      "white",
      "red",
      "green",
      "blue",
      "gray",
      "grey",
      "orange",
      "yellow",
      "purple",
      "pink",
    ].includes(value)
  )
    return value;
  return fallback;
}

function escapeText(text: string) {
  // XML 1.0 permits tabs and line breaks, but forbids other low control bytes.
  return text
    .replace(
      /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,
      "",
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function extents(points: Point[]): Bounds {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

// Include the last point so sampled freehand strokes and arrows keep their tips.
function sampledPoints(value: unknown): Point[] {
  if (!Array.isArray(value)) return [];
  const length = Math.min(value.length, 96);
  const result: Point[] = [];
  for (let index = 0; index < length; index++) {
    const point =
      value[
        length === 1
          ? 0
          : Math.round((index * (value.length - 1)) / (length - 1))
      ];
    if (
      Array.isArray(point) &&
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1])
    ) {
      result.push([number(point[0]), number(point[1])]);
    }
  }
  return result;
}

function shapeOf(element: Record<string, unknown>): Shape | null {
  const x = number(element.x);
  const y = number(element.y);
  const w = number(element.width, 0, 0);
  const h = number(element.height, 0, 0);
  const halfW = w / 2;
  const halfH = h / 2;
  const angle = number(element.angle, 0, -Math.PI * 2, Math.PI * 2);
  const stroke = paint(element.strokeColor, "#465047");
  const fill = paint(element.backgroundColor, "none");
  const thickness = number(element.strokeWidth, 1.5, 0.1, 32);
  const opacity = number(element.opacity, 100, 0, 100) / 100;
  if (!opacity) return null;
  let points: Point[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  let body: string;

  switch (element.type) {
    case "line":
    case "arrow":
    case "freedraw": {
      points = sampledPoints(element.points);
      if (!points.length) return null;
      if (points.length === 1) {
        body = `<circle cx="${points[0][0]}" cy="${points[0][1]}" r="${Math.max(1, thickness / 2)}" fill="${stroke}"/>`;
        break;
      }
      const start =
        element.type === "arrow" && element.startArrowhead
          ? ' marker-start="url(#tip)"'
          : "";
      const end =
        element.type === "arrow" && element.endArrowhead !== null
          ? ' marker-end="url(#tip)"'
          : "";
      const lineFill =
        element.type === "line" && fill !== "none" ? fill : "none";
      body = `<polyline points="${points.map((p) => p.join(",")).join(" ")}" fill="${lineFill}"${start}${end}/>`;
      break;
    }
    case "text": {
      if (typeof element.text !== "string" || !element.text.trim()) return null;
      const size = number(element.fontSize, 20, 1, 512);
      const line = number(element.lineHeight, 1.25, 0.75, 3);
      const alignment = element.textAlign;
      const anchor =
        alignment === "center"
          ? "middle"
          : alignment === "right"
            ? "end"
            : "start";
      const left =
        alignment === "center" ? halfW : alignment === "right" ? w : 0;
      const lines = element.text
        .slice(0, 960)
        .split(/\r?\n/)
        .slice(0, 10)
        .map(
          (text, index) =>
            `<tspan x="${left}" y="${number(size * 0.85 + index * size * line)}">${escapeText(text.slice(0, 96))}</tspan>`,
        )
        .join("");
      body = `<text text-anchor="${anchor}" stroke="none" fill="${stroke}" font-family="sans-serif" font-size="${size}">${lines}</text>`;
      break;
    }
    case "ellipse":
      body = `<ellipse cx="${halfW}" cy="${halfH}" rx="${halfW}" ry="${halfH}"/>`;
      break;
    case "diamond":
      body = `<polygon points="${halfW},0 ${w},${halfH} ${halfW},${h} 0,${halfH}"/>`;
      break;
    case "rectangle":
    case "frame":
    case "magicframe":
      body = `<rect width="${w}" height="${h}" rx="${element.roundness ? Math.min(halfW, halfH, 12) : 0}"/>`;
      break;
    case "image":
    case "embeddable":
    case "iframe":
      body = `<rect width="${w}" height="${h}" fill="#e5eae6" stroke="#87988b"/><path d="M0 ${h} L${number(w * 0.3)} ${number(h * 0.56)} L${halfW} ${number(h * 0.76)} L${number(w * 0.74)} ${number(h * 0.42)} L${w} ${h}Z" fill="#c4cfbf" stroke="none"/>`;
      break;
    default:
      return null;
  }

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const bounds = extents(
    points.map(([lx, ly]): Point => [
      x + halfW + (lx - halfW) * cos - (ly - halfH) * sin,
      y + halfH + (lx - halfW) * sin + (ly - halfH) * cos,
    ]),
  );
  const dash =
    element.strokeStyle === "dashed"
      ? ` stroke-dasharray="${thickness * 4} ${thickness * 3}"`
      : element.strokeStyle === "dotted"
        ? ` stroke-dasharray="${thickness} ${thickness * 2}"`
        : "";
  const transform =
    `translate(${x} ${y})` +
    (angle
      ? ` rotate(${number((angle * 180) / Math.PI)} ${halfW} ${halfH})`
      : "");
  return {
    bounds,
    markup: `<g transform="${transform}" opacity="${opacity}" stroke="${stroke}" fill="${fill}" stroke-width="${thickness}"${dash}>${body}</g>`,
  };
}

export function renderThumbnail(sql: SqlStorage): Response {
  const shapes: Shape[] = [];
  const rows = sql.exec<{ body: string }>(`
    SELECT body FROM elements
    WHERE coalesce(json_extract(body,'$.isDeleted'), 0) = 0
      AND coalesce(json_extract(body,'$.opacity'), 100) > 0
    ORDER BY json_extract(body,'$.index') COLLATE BINARY, rowid
    LIMIT 180
  `);
  for (const row of rows) {
    const element = JSON.parse(row.body) as unknown;
    if (!record(element)) continue;
    const shape = shapeOf(element);
    if (shape) shapes.push(shape);
  }
  if (!shapes.length) return new Response(null, { status: 204, headers });
  const bounds = extents(
    shapes.flatMap(({ bounds: b }): Point[] => [
      [b.left, b.top],
      [b.right, b.bottom],
    ]),
  );
  const width = Math.max(1, bounds.right - bounds.left);
  const height = Math.max(1, bounds.bottom - bounds.top);
  const pad = Math.max(8, Math.max(width, height) * 0.07);
  const viewBox = [
    bounds.left - pad,
    bounds.top - pad,
    width + pad * 2,
    height + pad * 2,
  ]
    .map((n) => Math.round(n * 100) / 100)
    .join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" stroke-linecap="round" stroke-linejoin="round"><defs><marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="m1 1 7 4-7 4" stroke="context-stroke" stroke-width="1.5" fill="none"/></marker></defs>${shapes.map((s) => s.markup).join("")}</svg>`;
  return new Response(svg, { headers });
}
