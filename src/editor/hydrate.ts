import { restoreElements } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { validDrawingElement } from "../../worker/validate-element";

export function hydrateElements(rows: readonly unknown[]) {
  const elements: OrderedExcalidrawElement[] = [];
  let skipped = 0;
  for (const row of rows) {
    if (!validDrawingElement(row)) {
      skipped++;
      continue;
    }
    // Current peers send complete native elements, including in-progress
    // strokes. Native restore would discard one-point strokes as invisible.
    const fullBase =
      Array.isArray(row.groupIds) &&
      typeof row.x === "number" &&
      typeof row.y === "number" &&
      typeof row.width === "number" &&
      typeof row.height === "number" &&
      typeof row.strokeColor === "string" &&
      typeof row.fillStyle === "string" &&
      typeof row.angle === "number" &&
      typeof row.isDeleted === "boolean";
    const fullShape =
      (row.type !== "freedraw" || Array.isArray(row.pressures)) &&
      (row.type !== "text" ||
        (typeof row.originalText === "string" &&
          typeof row.fontFamily === "number" &&
          typeof row.lineHeight === "number" &&
          typeof row.fontSize === "number")) &&
      (row.type !== "image" || Array.isArray(row.scale));
    if (fullBase && fullShape) {
      elements.push(row as unknown as OrderedExcalidrawElement);
      continue;
    }
    // Preserve the server revision even if native migration recalculates an
    // index or dimensions. Future packets compare against that same revision.
    try {
      const migrated = { ...row };
      if (row.type === "freedraw") migrated.pressures ??= [];
      if (row.type === "text") {
        migrated.fontSize ??= 20;
        migrated.fontFamily ??= 2;
      }
      const [shape] = restoreElements(
        [migrated as unknown as OrderedExcalidrawElement],
        undefined,
      );
      if (shape)
        elements.push({
          ...shape,
          version: row.version,
          versionNonce: row.versionNonce,
        });
    } catch {
      skipped++;
    }
  }
  return { elements, skipped };
}
