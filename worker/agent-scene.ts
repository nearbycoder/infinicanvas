import {
  drawingOperation,
  type DrawingOperation as Operation,
} from "./drawing-input";
import { generateKeyBetween } from "fractional-indexing";
import { MAX_FRAME, Scene, SceneError } from "./scene";
import { record, validId, type SceneElement } from "./validate-element";

export class AgentSceneError extends SceneError {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
type Point = [number, number];
type Link = { type: "arrow" | "text"; id: string };
const fields = Object.keys(drawingOperation.shape);
const shapeTypes = new Set(["rectangle", "diamond", "ellipse"]);
const creatable = new Set([...shapeTypes, "line", "arrow", "text"]);
const encoder = new TextEncoder();
const randomInt = () => crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
const links = (e: SceneElement): Link[] =>
  Array.isArray(e.boundElements) ? e.boundElements : [];
const binding = (value: unknown) =>
  record(value) && validId(value.elementId) ? value.elementId : null;
const isLine = (e: SceneElement) => e.type === "line" || e.type === "arrow";
function checkOperation(value: unknown): Operation {
  const parsed = drawingOperation.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AgentSceneError(
      "Invalid drawing field " + issue.path.join(".") + ": " + issue.message,
    );
  }
  const op = parsed.data,
    metadata = ["op", "id", "expectedVersion", "expectedVersionNonce"];
  if (op.op === "create" && !op.type)
    throw new AgentSceneError("Choose a type for each new element.");
  if (
    op.op === "delete" &&
    Object.keys(op).some((key) => !metadata.includes(key))
  )
    throw new AgentSceneError("Delete takes only an ID and optional revision.");
  if (
    op.op === "update" &&
    !Object.keys(op).some((key) => key !== "type" && !metadata.includes(key))
  )
    throw new AgentSceneError("Supply at least one property to update.");
  if (op.points && (op.points[0][0] !== 0 || op.points[0][1] !== 0))
    throw new AgentSceneError("Start relative points at [0,0].");
  return op;
}

function newElement(type: string, id: string, index: string): SceneElement {
  return {
    type,
    id,
    index,
    x: 0,
    y: 0,
    width: 160,
    height: 80,
    angle: 0,
    strokeColor: "#30344a",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    roundness: null,
    seed: randomInt(),
    version: 1,
    versionNonce: randomInt(),
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
  };
}

// The Worker has no text renderer. Approximate Helvetica advances for native editable text.
// The browser will measure exactly the next time a user edits it.
function layoutText(e: SceneElement, content: string, maxWidth?: number) {
  const fontSize = Number(e.fontSize) || 20,
    lineHeight = Number(e.lineHeight) || 1.25;
  const measure = (s: string) =>
    Array.from(s).reduce((width, char) => {
      const advance = /[\s.,'!:;|ilI]/u.test(char)
        ? 0.28
        : /[WwMm@%]/u.test(char)
          ? 0.84
          : char.charCodeAt(0) > 255
            ? 1
            : 0.56;
      return width + fontSize * advance;
    }, 0);
  const lines: string[] = [];
  for (const original of content.replace(/\r\n?/g, "\n").split("\n")) {
    if (!maxWidth || measure(original) <= maxWidth) {
      lines.push(original);
      continue;
    }
    let line = "",
      width = 0;
    for (const char of original) {
      const advance = measure(char);
      if (line && width + advance > maxWidth) {
        lines.push(line.trimEnd());
        line = "";
        width = 0;
      }
      line += char;
      width += advance;
    }
    lines.push(line);
  }
  return {
    ...e,
    originalText: content,
    text: lines.join("\n"),
    fontSize,
    lineHeight,
    width: lines.reduce((max, line) => Math.max(max, measure(line)), 1),
    height: lines.length * fontSize * lineHeight,
  };
}

function center(e: SceneElement): Point {
  return [
    Number(e.x ?? 0) + Number(e.width ?? 0) / 2,
    Number(e.y ?? 0) + Number(e.height ?? 0) / 2,
  ];
}
function edgePoint(e: SceneElement, toward: Point, direction: number): Point {
  const [cx, cy] = center(e),
    angle = Number(e.angle) || 0,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  let dx = toward[0] - cx,
    dy = toward[1] - cy;
  if (dx === 0 && dy === 0) dx = direction;
  const localX = cos * dx + sin * dy,
    localY = -sin * dx + cos * dy;
  const w = Math.max(0.01, Math.abs(Number(e.width ?? 0)) / 2),
    h = Math.max(0.01, Math.abs(Number(e.height ?? 0)) / 2);
  const u = Math.abs(localX) / w,
    v = Math.abs(localY) / h;
  const scale =
    e.type === "ellipse"
      ? Math.hypot(u, v)
      : e.type === "diamond"
        ? u + v
        : Math.max(u, v);
  return [cx + dx / scale, cy + dy / scale];
}

// Native elbow bindings identify a point in the target's unrotated box.
function elbowAnchor(shape: SceneElement, toward: Point, oldBinding: unknown) {
  const [cx, cy] = center(shape),
    angle = Number(shape.angle) || 0,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  const w = Math.max(0.01, Number(shape.width ?? 0)),
    h = Math.max(0.01, Number(shape.height ?? 0));
  const dx = toward[0] - cx,
    dy = toward[1] - cy;
  const localX = dx * cos + dy * sin,
    localY = dy * cos - dx * sin;
  const existing =
    record(oldBinding) && Array.isArray(oldBinding.fixedPoint)
      ? oldBinding.fixedPoint
      : undefined;
  const fixed: Point = existing
    ? [existing[0], existing[1]]
    : Math.abs(localX / w) >= Math.abs(localY / h)
      ? [localX >= 0 ? 1 : 0, 0.5]
      : [0.5, localY >= 0 ? 1 : 0];
  const x = (fixed[0] - 0.5) * w,
    y = (fixed[1] - 0.5) * h;
  const point: Point = [cx + x * cos - y * sin, cy + x * sin + y * cos];
  return {
    point,
    binding: { elementId: shape.id, focus: 0, gap: 0, fixedPoint: fixed },
  };
}

function extents(points: Point[]) {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const [px, py] of points) {
    left = Math.min(left, px);
    right = Math.max(right, px);
    top = Math.min(top, py);
    bottom = Math.max(bottom, py);
  }
  return { left, right, top, bottom };
}
function worldPoints(line: SceneElement): Point[] {
  const points = line.points as Point[];
  const x = Number(line.x ?? 0),
    y = Number(line.y ?? 0);
  if (!line.angle) return points.map(([dx, dy]) => [x + dx, y + dy]);
  // A linear element's origin is its first point. Its rotation center is the
  // midpoint of all point extrema, which may be to the left of that origin.
  const { left, right, top, bottom } = extents(points);
  const cx = (left + right) / 2,
    cy = (top + bottom) / 2;
  const cos = Math.cos(Number(line.angle)),
    sin = Math.sin(Number(line.angle));
  return points.map(([dx, dy]) => [
    x + cx + (dx - cx) * cos - (dy - cy) * sin,
    y + cy + (dx - cx) * sin + (dy - cy) * cos,
  ]);
}
function setPoints(e: SceneElement, points: Point[]): SceneElement {
  const [x, y] = points[0],
    { left, right, top, bottom } = extents(points);
  return {
    ...e,
    x,
    y,
    angle: 0,
    width: right - left,
    height: bottom - top,
    points: points.map(([px, py]) => [px - x, py - y]),
  };
}

type Revision = Pick<SceneElement, "id" | "version" | "versionNonce"> & {
  isDeleted: boolean;
};
type BatchResult = {
  requestId: string;
  elements: Revision[];
  replayed: boolean;
};
const revision = (e: SceneElement): Revision => ({
  id: e.id,
  version: e.version,
  versionNonce: e.versionNonce,
  isDeleted: e.isDeleted === true,
});

class EditBatch {
  private original = new Map<string, SceneElement | null>();
  readonly changed = new Map<string, SceneElement>();
  private loadedBytes = 0;
  private lastIndex?: string | null;
  constructor(private sql: SqlStorage) {}
  private get(id: string): SceneElement | undefined {
    const staged = this.changed.get(id);
    if (staged) return staged;
    if (!this.original.has(id)) {
      const row = this.sql
        .exec<{
          body: string;
          bytes: number;
        }>("SELECT body,bytes FROM elements WHERE id=?", id)
        .toArray()[0];
      this.loadedBytes += row?.bytes || 0;
      if (this.loadedBytes > MAX_FRAME)
        throw new AgentSceneError(
          "This edit touches too much drawing data. Split it into smaller batches.",
        );
      this.original.set(id, row ? JSON.parse(row.body) : null);
    }
    return this.original.get(id) ?? undefined;
  }
  private live(id: string) {
    const e = this.get(id);
    if (!e || e.isDeleted)
      throw new AgentSceneError("Element is unavailable: " + id, 404);
    return e;
  }
  private save(e: SceneElement) {
    const prior = this.original.get(e.id);
    this.changed.set(e.id, {
      ...e,
      version: (prior?.version ?? 0) + 1,
      versionNonce: randomInt(),
      updated: Date.now(),
    });
    if (this.changed.size > 500)
      throw new AgentSceneError(
        "This edit affects more than 500 elements. Split the changes.",
      );
  }
  private make(type: string, id: string) {
    if (this.get(id))
      throw new AgentSceneError("An element already uses ID " + id, 409);
    if (this.lastIndex === undefined) {
      this.sql.exec(
        "CREATE INDEX IF NOT EXISTS drawing_layer_order ON elements(json_extract(body,'$.index'))",
      );
      this.lastIndex = this.sql
        .exec<{
          k: string | null;
        }>("SELECT MAX(json_extract(body,'$.index')) AS k FROM elements")
        .one().k;
    }
    this.lastIndex = generateKeyBetween(this.lastIndex, null);
    return newElement(type, id, this.lastIndex);
  }
  private link(id: string | null, other: SceneElement, add: boolean) {
    if (!id) return;
    const target = this.get(id);
    if (!target || target.isDeleted) return;
    const list = links(target);
    if (list.some((ref) => ref.id === other.id) === add) return;
    const after = list.filter((ref) => ref.id !== other.id);
    if (add)
      after.push({
        type: other.type === "arrow" ? "arrow" : "text",
        id: other.id,
      });
    this.save({ ...target, boundElements: after.length ? after : null });
  }
  private label(shape: SceneElement, content?: string, fontSize?: number) {
    const id = links(shape).find((l) => l.type === "text")?.id;
    let label = id ? this.get(id) : undefined;
    if (content === "") {
      if (label) {
        this.save({ ...label, isDeleted: true });
        this.link(shape.id, label, false);
      }
      return;
    }
    if (!label || label.isDeleted) {
      if (content === undefined) return;
      label = this.make("text", crypto.randomUUID());
      label = {
        ...label,
        fontFamily: 2,
        fontSize: 20,
        lineHeight: 1.25,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: shape.id,
        autoResize: true,
      };
      this.link(shape.id, label, true);
    }
    const inner =
      shape.type === "diamond"
        ? 0.5
        : shape.type === "ellipse"
          ? Math.SQRT1_2
          : 1;
    const available = Math.max(1, Number(shape.width) * inner - 10);
    const text = layoutText(
      { ...label, fontSize: fontSize ?? label.fontSize },
      content ?? String(label.originalText ?? label.text),
      available,
    );
    const [cx, cy] = center(shape);
    this.save({
      ...text,
      x: cx - text.width / 2,
      y: cy - text.height / 2,
      angle: shape.angle,
    });
  }
  private connect(line: SceneElement) {
    const fromId = binding(line.startBinding),
      toId = binding(line.endBinding);
    if (!fromId && !toId) return line;
    if (fromId && fromId === toId)
      throw new AgentSceneError(
        "A bound connector needs two different target shapes.",
      );
    const target = (id: string | null) => {
      if (!id) return undefined;
      const e = this.live(id);
      if (
        ![
          "rectangle",
          "diamond",
          "ellipse",
          "text",
          "image",
          "frame",
          "magicframe",
          "embeddable",
          "iframe",
        ].includes(e.type) ||
        e.containerId
      )
        throw new AgentSceneError(
          "Connector target must be a shape or standalone text: " + id,
        );
      return e;
    };
    const from = target(fromId),
      to = target(toId),
      points = worldPoints(line);
    if (points.length < 2) return line; // Native clients can publish a stroke in progress.
    const end = points.length - 1;
    const startToward = points.length === 2 && to ? center(to) : points[1];
    const endToward =
      points.length === 2 && from ? center(from) : points[end - 1];
    const startAnchor =
      line.elbowed && from
        ? elbowAnchor(from, startToward, line.startBinding)
        : undefined;
    const endAnchor =
      line.elbowed && to
        ? elbowAnchor(to, endToward, line.endBinding)
        : undefined;
    const first =
      startAnchor?.point ??
      (from ? edgePoint(from, startToward, 1) : points[0]);
    const last =
      endAnchor?.point ?? (to ? edgePoint(to, endToward, -1) : points[end]);
    if (line.elbowed && end > 1) {
      // Preserve the direction of the native orthogonal connector's end segments.
      if (points[0][0] === points[1][0]) points[1] = [first[0], points[1][1]];
      else points[1] = [points[1][0], first[1]];
      if (points[end][0] === points[end - 1][0])
        points[end - 1] = [last[0], points[end - 1][1]];
      else points[end - 1] = [points[end - 1][0], last[1]];
    }
    points[0] = first;
    points[end] = last;
    if (
      line.elbowed &&
      end === 1 &&
      first[0] !== last[0] &&
      first[1] !== last[1]
    )
      points.splice(1, 0, [last[0], first[1]]);
    const connected = setPoints(line, points);
    if (!line.elbowed) return connected;
    const relative = connected.points as Point[];
    return {
      ...connected,
      startBinding: startAnchor?.binding ?? line.startBinding,
      endBinding: endAnchor?.binding ?? line.endBinding,
      fixedSegments: Array.isArray(line.fixedSegments)
        ? line.fixedSegments.flatMap((segment) =>
            record(segment) &&
            Number.isInteger(segment.index) &&
            Number(segment.index) > 0 &&
            Number(segment.index) < relative.length
              ? [
                  {
                    ...segment,
                    start: relative[Number(segment.index) - 1],
                    end: relative[Number(segment.index)],
                  },
                ]
              : [],
          )
        : null,
    };
  }

  private erase(e: SceneElement) {
    this.link(binding(e.startBinding), e, false);
    this.link(binding(e.endBinding), e, false);
    this.link(
      typeof e.containerId === "string" ? e.containerId : null,
      e,
      false,
    );
    for (const ref of links(e)) {
      const related = this.get(ref.id);
      if (!related || related.isDeleted) continue;
      if (related.type === "text" && related.containerId === e.id)
        this.save({ ...related, isDeleted: true });
      if (related.type === "arrow")
        this.save({
          ...related,
          startBinding:
            binding(related.startBinding) === e.id
              ? null
              : related.startBinding,
          endBinding:
            binding(related.endBinding) === e.id ? null : related.endBinding,
        });
    }
    if (e.type === "frame" || e.type === "magicframe") {
      const children = this.sql.exec<{ id: string }>(
        "SELECT id FROM elements WHERE json_extract(body,'$.frameId')=? AND NOT coalesce(json_extract(body,'$.isDeleted'),0) LIMIT 501",
        e.id,
      );
      for (const child of children) {
        const row = this.get(child.id);
        if (row) this.save({ ...row, frameId: null });
      }
    }
    this.save({ ...e, isDeleted: true, boundElements: null });
  }

  run(op: Operation) {
    let e = op.op === "create" ? this.make(op.type!, op.id) : this.live(op.id);
    const baseline = this.original.get(e.id);
    if (
      (op.expectedVersion !== undefined &&
        op.expectedVersion !== baseline?.version) ||
      (op.expectedVersionNonce !== undefined &&
        op.expectedVersionNonce !== baseline?.versionNonce)
    )
      throw new AgentSceneError(
        "Element " + e.id + " changed. Read its current revision and retry.",
        409,
      );
    if (e.locked) throw new AgentSceneError("Element is locked: " + e.id, 409);
    if (op.op === "delete") {
      this.erase(e);
      return;
    }
    if (op.type && op.type !== e.type)
      throw new AgentSceneError(
        "The type of an existing element cannot change.",
      );
    if (op.label !== undefined && !shapeTypes.has(e.type))
      throw new AgentSceneError(
        "Labels apply to rectangles, diamonds, and ellipses.",
      );
    if (op.text !== undefined && e.type !== "text")
      throw new AgentSceneError(
        "Use label for a shape and text for a text element.",
      );
    if (
      (op.fromId !== undefined || op.toId !== undefined) &&
      e.type !== "arrow"
    )
      throw new AgentSceneError("Bindings apply to arrows.");
    if (op.points !== undefined && !isLine(e))
      throw new AgentSceneError("Points apply to a line or arrow.");
    if (
      op.fontSize !== undefined &&
      e.type !== "text" &&
      !shapeTypes.has(e.type)
    )
      throw new AgentSceneError("Font size applies to text or a shape label.");

    const geometry =
      op.x !== undefined ||
      op.y !== undefined ||
      op.width !== undefined ||
      op.height !== undefined;
    if (!creatable.has(e.type) && geometry)
      throw new AgentSceneError(
        "Geometry editing is supported for shapes, text, lines and arrows.",
      );
    const old = e;
    e = { ...e };
    for (const key of [
      "x",
      "y",
      "width",
      "height",
      "strokeWidth",
      "strokeColor",
      "backgroundColor",
    ] as const)
      if (op[key] !== undefined) e[key] = op[key];
    if (e.type === "text") {
      if (op.op === "create" && !op.text)
        throw new AgentSceneError("New text elements require text.");
      if (op.width !== undefined || op.height !== undefined)
        throw new AgentSceneError(
          "Text dimensions are determined by its font size and content.",
        );
      if (e.containerId && geometry)
        throw new AgentSceneError(
          "Move the container to reposition a bound label.",
        );
      if (op.op === "create")
        Object.assign(e, {
          fontFamily: 2,
          fontSize: 20,
          lineHeight: 1.25,
          textAlign: "left",
          verticalAlign: "top",
          containerId: null,
          autoResize: true,
        });
      if (op.text !== undefined || op.fontSize !== undefined)
        e = layoutText(
          { ...e, fontSize: op.fontSize ?? e.fontSize },
          op.text ?? String(e.originalText ?? e.text),
        );
    }
    if (isLine(e)) {
      if (
        (op.width !== undefined || op.height !== undefined) &&
        op.op !== "create"
      )
        throw new AgentSceneError(
          "Use points to change line or arrow dimensions.",
        );
      if (op.op === "create")
        Object.assign(e, {
          points: [
            [0, 0],
            [op.width ?? 160, op.height ?? 0],
          ],
          lastCommittedPoint: null,
          startBinding: null,
          endBinding: null,
          startArrowhead: null,
          endArrowhead: e.type === "arrow" ? "arrow" : null,
          ...(e.type === "arrow" ? { elbowed: false } : {}),
        });
      if (op.points) {
        if (
          e.elbowed &&
          op.points.some(
            (p, i, points) =>
              i > 0 && p[0] !== points[i - 1][0] && p[1] !== points[i - 1][1],
          )
        )
          throw new AgentSceneError(
            "Elbow arrows use horizontal and vertical segments.",
          );
        e = {
          ...e,
          points: op.points,
          angle: 0,
          ...(e.elbowed ? { fixedSegments: null } : {}),
        };
      }
      if (op.fromId !== undefined)
        e.startBinding = op.fromId
          ? { elementId: op.fromId, gap: 0, focus: 0 }
          : null;
      if (op.toId !== undefined)
        e.endBinding = op.toId
          ? { elementId: op.toId, gap: 0, focus: 0 }
          : null;
      if (op.op === "create" || op.points) e = setPoints(e, worldPoints(e));
      if (
        geometry ||
        op.points ||
        op.fromId !== undefined ||
        op.toId !== undefined ||
        op.op === "create"
      )
        e = this.connect(e);
      if (e.type === "arrow") {
        const previous = [binding(old.startBinding), binding(old.endBinding)],
          next = [binding(e.startBinding), binding(e.endBinding)];
        for (const id of previous)
          if (!next.includes(id)) this.link(id, e, false);
        for (const id of next) this.link(id, e, true);
      }
    }
    this.save(e);
    if (
      shapeTypes.has(e.type) &&
      (geometry || op.label !== undefined || op.fontSize !== undefined)
    )
      this.label(e, op.label, op.fontSize);
    if (
      e.type === "text" &&
      typeof e.containerId === "string" &&
      (op.text !== undefined || op.fontSize !== undefined)
    ) {
      const parent = this.live(e.containerId);
      if (shapeTypes.has(parent.type)) this.label(parent, op.text, op.fontSize);
    }
    if (
      geometry ||
      (e.type === "text" &&
        (op.text !== undefined || op.fontSize !== undefined))
    ) {
      for (const ref of links(e)) {
        if (ref.type !== "arrow") continue;
        const arrow = this.get(ref.id);
        if (arrow && !arrow.isDeleted) this.save(this.connect(arrow));
      }
    }
  }
}

function summarize(e: SceneElement, sql: SqlStorage) {
  const result: Record<string, unknown> = { ...revision(e), type: e.type };
  for (const key of [
    "x",
    "y",
    "width",
    "height",
    "angle",
    "strokeColor",
    "backgroundColor",
    "strokeWidth",
    "fontSize",
    "containerId",
    "frameId",
    "locked",
  ]) {
    if (e[key] != null) result[key] = e[key];
  }
  if (Array.isArray(e.groupIds)) result.groupIds = e.groupIds.slice(0, 64);
  if (e.type === "text") {
    const text = String(e.originalText ?? e.text ?? "");
    result.text = text.slice(0, 4096);
    if (text.length > 4096) result.textTruncated = true;
  }
  const labelId = links(e).find((ref) => ref.type === "text")?.id;
  if (labelId) {
    const row = sql
      .exec<{
        text: string | null;
      }>(
        "SELECT substr(coalesce(json_extract(body,'$.originalText'),json_extract(body,'$.text')),1,4096) AS text FROM elements WHERE id=? AND NOT coalesce(json_extract(body,'$.isDeleted'),0)",
        labelId,
      )
      .toArray()[0];
    if (row?.text != null) {
      result.label = row.text;
      result.labelId = labelId;
    }
  }
  if (e.type === "arrow") {
    result.fromId = binding(e.startBinding);
    result.toId = binding(e.endBinding);
  }
  if (Array.isArray(e.points)) {
    result.points = e.points.slice(0, 64);
    if (e.points.length > 64) {
      result.pointsTruncated = true;
      result.pointCount = e.points.length;
    }
  }
  return result;
}

export class AgentScene {
  constructor(
    private storage: DurableObjectStorage,
    private scene: Scene,
  ) {
    storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_receipts (user_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, response TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id,request_id));
      CREATE INDEX IF NOT EXISTS agent_receipt_time ON agent_receipts(created_at);
    `);
  }
  clear() {
    this.storage.sql.exec("DELETE FROM agent_receipts");
  }
  read(query: URLSearchParams) {
    const cursor = Number(query.get("cursor") ?? 0),
      limit = Number(query.get("limit") ?? 50);
    if (
      !Number.isSafeInteger(cursor) ||
      cursor < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new AgentSceneError(
        "Use a cursor of 0 or greater and a limit of 1–100.",
      );
    // Never hydrate image payloads, and stream rows out of SQLite individually.
    const rows = this.storage.sql.exec<{ pos: number; body: string }>(
      "SELECT rowid AS pos,body FROM elements WHERE rowid>? AND NOT coalesce(json_extract(body,'$.isDeleted'),0) ORDER BY rowid LIMIT ?",
      cursor,
      limit + 1,
    );
    const elements: Record<string, unknown>[] = [];
    let last = cursor,
      nextCursor: number | null = null,
      bytes = 0;
    for (const row of rows) {
      if (elements.length >= limit || bytes >= 192 * 1024) {
        nextCursor = last;
        break;
      }
      const summary = summarize(JSON.parse(row.body), this.storage.sql);
      elements.push(summary);
      last = row.pos;
      bytes += encoder.encode(JSON.stringify(summary)).length;
    }
    return { elements, nextCursor };
  }
  async prepare(body: unknown) {
    if (
      !record(body) ||
      !validId(body.requestId) ||
      !Array.isArray(body.operations) ||
      body.operations.length < 1 ||
      body.operations.length > 100
    )
      throw new AgentSceneError(
        "Supply a requestId and 1–100 drawing operations.",
      );
    const operations = body.operations.map(checkOperation);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(JSON.stringify(operations, fields)),
    );
    const fingerprint = Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    return { requestId: body.requestId, operations, fingerprint };
  }
  apply(userId: string, input: Awaited<ReturnType<AgentScene["prepare"]>>) {
    const { requestId, fingerprint, operations } = input,
      sql = this.storage.sql;
    return this.storage.transactionSync(() => {
      const now = Date.now();
      sql.exec(
        "DELETE FROM agent_receipts WHERE created_at<?",
        now - 7 * 86_400_000,
      );
      const old = sql
        .exec<{
          fingerprint: string;
          response: string;
        }>(
          "SELECT fingerprint,response FROM agent_receipts WHERE user_id=? AND request_id=?",
          userId,
          requestId,
        )
        .toArray()[0];
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw new AgentSceneError(
            "This requestId was used with different operations.",
            409,
          );
        return {
          result: {
            ...(JSON.parse(old.response) as BatchResult),
            replayed: true,
          },
          changes: [] as SceneElement[],
        };
      }
      const batch = new EditBatch(sql);
      for (const op of operations) batch.run(op);
      const edited = Array.from(batch.changed.values());
      if (encoder.encode(JSON.stringify(edited)).length > MAX_FRAME - 1024)
        throw new AgentSceneError(
          "This edit exceeds the live update size. Split it into smaller batches.",
        );
      const { elements: changes } = this.scene.apply(edited, {});
      if (changes.length !== edited.length)
        throw new AgentSceneError(
          "A drawing revision changed. Read the current board and retry.",
          409,
        );
      const result: BatchResult = {
        requestId,
        elements: changes.map(revision),
        replayed: false,
      };
      sql.exec(
        "INSERT INTO agent_receipts VALUES(?,?,?,?,?)",
        userId,
        requestId,
        fingerprint,
        JSON.stringify(result),
        now,
      );
      return { result, changes };
    });
  }
}
