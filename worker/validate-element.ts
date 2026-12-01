// Kept independent of DOM and Worker APIs so saved scenes and incoming writes
// pass through the same structural checks.
export type SceneElement = Record<string, unknown> & {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
};
const elementTypes = new Set([
  "rectangle",
  "ellipse",
  "diamond",
  "line",
  "arrow",
  "freedraw",
  "text",
  "image",
  "frame",
  "magicframe",
  "embeddable",
  "iframe",
]);
const numericFields = [
  "x",
  "y",
  "width",
  "height",
  "angle",
  "seed",
  "opacity",
  "strokeWidth",
  "roughness",
  "updated",
];
const stringFields = [
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeStyle",
];

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function validId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 160 &&
    !["__proto__", "constructor", "prototype"].includes(value)
  );
}
function point(value: unknown): boolean {
  return (
    Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
  );
}
function binding(value: unknown): boolean {
  return (
    value == null ||
    (record(value) &&
      validId(value.elementId) &&
      Number.isFinite(value.gap) &&
      Number.isFinite(value.focus) &&
      (value.fixedPoint == null || point(value.fixedPoint)))
  );
}
function fractionalIndex(value: unknown): boolean {
  if (value == null) return true;
  if (
    typeof value !== "string" ||
    value.length > 512 ||
    !/^[a-zA-Z][a-zA-Z0-9]+$/.test(value)
  )
    return false;
  const head = value.charCodeAt(0);
  const integerLength = head >= 97 ? head - 97 + 2 : 90 - head + 2;
  return (
    value.length >= integerLength &&
    !value.slice(integerLength).endsWith("0") &&
    value !== "A" + "0".repeat(26)
  );
}
function validShapeFields(row: Record<string, unknown>): boolean {
  if (row.type === "text") {
    return (
      typeof row.text === "string" &&
      (row.originalText == null || typeof row.originalText === "string") &&
      (row.font == null || typeof row.font === "string") &&
      (row.fontSize === undefined ||
        (Number(row.fontSize) > 0 && Number.isFinite(row.fontSize))) &&
      (row.fontFamily === undefined || Number.isInteger(row.fontFamily)) &&
      (row.lineHeight === undefined ||
        (Number.isFinite(row.lineHeight) && Number(row.lineHeight) > 0))
    );
  }
  if (row.type === "freedraw" || row.type === "arrow" || row.type === "line") {
    if (
      !Array.isArray(row.points) ||
      row.points.length === 0 ||
      !row.points.every(point)
    )
      return false;
    if (row.type === "freedraw")
      return (
        row.pressures == null ||
        (Array.isArray(row.pressures) && row.pressures.every(Number.isFinite))
      );
    return (
      binding(row.startBinding) &&
      binding(row.endBinding) &&
      (row.fixedSegments == null ||
        (Array.isArray(row.fixedSegments) &&
          row.fixedSegments.every(
            (segment) =>
              record(segment) &&
              point(segment.start) &&
              point(segment.end) &&
              Number.isInteger(segment.index),
          )))
    );
  }
  if (row.type === "image") {
    return (
      (row.fileId == null || validId(row.fileId)) &&
      (row.scale == null || point(row.scale)) &&
      (row.crop == null ||
        (record(row.crop) &&
          ["x", "y", "width", "height", "naturalWidth", "naturalHeight"].every(
            (key) =>
              Number.isFinite((row.crop as Record<string, unknown>)[key]),
          )))
    );
  }
  return true;
}
export function validDrawingElement(row: unknown): row is SceneElement {
  if (
    !record(row) ||
    !validId(row.id) ||
    typeof row.type !== "string" ||
    !elementTypes.has(row.type)
  )
    return false;
  if (
    !Number.isSafeInteger(row.version) ||
    Number(row.version) < 1 ||
    Number(row.version) > 2 ** 48 ||
    !Number.isSafeInteger(row.versionNonce)
  )
    return false;
  if (
    !numericFields.every(
      (key) => row[key] === undefined || Number.isFinite(row[key]),
    ) ||
    !stringFields.every(
      (key) => row[key] === undefined || typeof row[key] === "string",
    )
  )
    return false;
  if (
    !fractionalIndex(row.index) ||
    (row.link != null && typeof row.link !== "string")
  )
    return false;
  if (
    (row.frameId != null && !validId(row.frameId)) ||
    (row.containerId != null && !validId(row.containerId))
  )
    return false;
  if (
    row.groupIds != null &&
    !(Array.isArray(row.groupIds) && row.groupIds.every(validId))
  )
    return false;
  if (
    row.boundElementIds != null &&
    !(Array.isArray(row.boundElementIds) && row.boundElementIds.every(validId))
  )
    return false;
  if (
    row.boundElements != null &&
    !(
      Array.isArray(row.boundElements) &&
      row.boundElements.every(
        (link) =>
          record(link) &&
          validId(link.id) &&
          (link.type === "arrow" || link.type === "text"),
      )
    )
  )
    return false;
  if (
    row.roundness != null &&
    !(
      record(row.roundness) &&
      Number.isFinite(row.roundness.type) &&
      (row.roundness.value == null || Number.isFinite(row.roundness.value))
    )
  )
    return false;
  return validShapeFields(row);
}
