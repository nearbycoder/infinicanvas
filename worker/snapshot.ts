import type { SceneElement } from "./validate-element";

export const LEGACY_SCENE_BYTES = 16 * 1024 * 1024;
const TARGET_PAGE_BYTES = 512 * 1024;
const MAX_RECORDS = 256;

// rowids are stable: scene updates change rows in place and deletions leave
// versioned tombstones. New rows above these high-water marks arrive through
// the live update broadcast. File data is immutable once published.
export interface SnapshotCursor {
  element: number;
  lastElement: number;
  file: number;
  lastFile: number;
}
export function beginSnapshot(sql: SqlStorage): SnapshotCursor {
  const { lastElement, lastFile } = sql
    .exec<{ lastElement: number; lastFile: number }>(
      `
    SELECT COALESCE((SELECT MAX(rowid) FROM elements),0) AS lastElement,
           COALESCE((SELECT MAX(rowid) FROM file_parts WHERE part=0),0) AS lastFile
  `,
    )
    .one();
  return { element: 0, file: 0, lastElement, lastFile };
}

export function snapshotPage(
  sql: SqlStorage,
  cursor: SnapshotCursor,
  targetBytes = TARGET_PAGE_BYTES,
) {
  const elements: SceneElement[] = [];
  const files: Record<string, unknown> = Object.create(null);
  let bytes = 0;
  if (cursor.element < cursor.lastElement) {
    for (const row of sql.exec<{ pos: number; body: string; bytes: number }>(
      "SELECT rowid AS pos,body,bytes FROM elements WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?",
      cursor.element,
      cursor.lastElement,
      MAX_RECORDS,
    )) {
      if (elements.length && bytes + row.bytes + 1 > targetBytes) break;
      elements.push(JSON.parse(row.body));
      bytes += row.bytes + 1;
      cursor.element = row.pos;
    }
  }
  if (
    cursor.element === cursor.lastElement &&
    cursor.file < cursor.lastFile &&
    elements.length < MAX_RECORDS
  ) {
    // Include a single large image in its own page; an encoded 2-MiB image fits
    // comfortably within our 4-MiB frame budget. Never materialize other images.
    for (const file of sql.exec<{ pos: number; file_id: string; size: number }>(
      `
      SELECT p.rowid AS pos,p.file_id,
        (SELECT SUM(length(CAST(s.body AS BLOB))) FROM file_parts s WHERE s.file_id=p.file_id) AS size
      FROM file_parts p WHERE p.part=0 AND p.rowid>? AND p.rowid<=? ORDER BY p.rowid LIMIT ?`,
      cursor.file,
      cursor.lastFile,
      MAX_RECORDS - elements.length,
    )) {
      if (bytes && bytes + file.size + file.file_id.length + 8 > targetBytes)
        break;
      const parts = Array.from(
        sql.exec<{ body: string }>(
          "SELECT body FROM file_parts WHERE file_id=? ORDER BY part",
          file.file_id,
        ),
        (row) => row.body,
      );
      files[file.file_id] = JSON.parse(parts.join(""));
      bytes += file.size + file.file_id.length + 8;
      cursor.file = file.pos;
    }
  }
  return {
    elements,
    files,
    more: cursor.element < cursor.lastElement || cursor.file < cursor.lastFile,
  };
}
