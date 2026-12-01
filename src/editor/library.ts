import { convertToExcalidrawElements, FONT_FAMILY, getNonDeletedElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { LibraryPersistenceAdapter } from "@excalidraw/excalidraw/data/library";
import type { LibraryItem } from "@excalidraw/excalidraw/types";

type Skeleton = ExcalidrawElementSkeleton;
const ink = "#30344a";
function shape(
  type: "rectangle" | "ellipse" | "diamond",
  x: number,
  y: number,
  width: number,
  height: number,
  fill = "transparent",
): Skeleton {
  return {
    type,
    x,
    y,
    width,
    height,
    backgroundColor: fill,
    strokeColor: ink,
    fillStyle: "solid",
    strokeWidth: 2,
    roughness: 0,
  };
}
function line(x: number, y: number, dx: number, dy: number): Skeleton {
  return { type: "line", x, y, width: dx, height: dy, strokeColor: ink, strokeWidth: 2, roughness: 0 };
}
function caption(text: string, x: number, y: number, fontSize = 16): Skeleton {
  return { type: "text", x, y, text, fontFamily: FONT_FAMILY.Helvetica, fontSize, strokeColor: ink };
}
function stencil(id: string, name: string, parts: Skeleton[]): LibraryItem {
  const elements = convertToExcalidrawElements(
    parts.map((part, index) => ({ ...part, id: `${id}-${index}`, groupIds: [id] })),
    { regenerateIds: false },
  );
  return {
    id: `infinicanvas-${id}`,
    name,
    created: 1,
    status: "published",
    elements: getNonDeletedElements(elements),
  };
}
function starterLibrary() {
  return [
    stencil("database", "Database", [
      shape("ellipse", 0, 62, 100, 26, "#deedff"),
      { ...shape("rectangle", 0, 13, 100, 62, "#deedff"), strokeColor: "transparent" },
      line(0, 13, 0, 62),
      line(100, 13, 0, 62),
      shape("ellipse", 0, 0, 100, 26, "#deedff"),
    ]),
    stencil(
      "server",
      "Server rack",
      [0, 27, 54].flatMap((y) => [
        shape("rectangle", 0, y, 112, 23, "#d9f4e6"),
        shape("ellipse", 9, y + 8, 6, 6, ink),
        line(75, y + 11, 25, 0),
      ]),
    ),
    stencil("browser", "Web client", [
      shape("rectangle", 0, 0, 130, 88, "#ffffff"),
      line(0, 19, 130, 0),
      ...[8, 18, 28].map((x) => shape("ellipse", x, 7, 5, 5, "#ebe6ff")),
    ]),
    stencil("actor", "UML actor", [
      shape("ellipse", 27, 0, 26, 26),
      line(40, 26, 0, 40),
      line(12, 40, 56, 0),
      line(40, 66, -24, 28),
      line(40, 66, 24, 28),
    ]),
    stencil("entity", "Entity table", [
      shape("rectangle", 0, 0, 150, 96, "#ffffff"),
      shape("rectangle", 0, 0, 150, 30, "#ebe6ff"),
      caption("Entity", 10, 5),
      caption("id", 10, 39),
      caption("attribute", 10, 65),
    ]),
    stencil("document", "Document", [
      {
        type: "line",
        x: 0,
        y: 0,
        width: 120,
        height: 85,
        points: [
          [0, 0],
          [120, 0],
          [120, 74],
          [100, 79],
          [85, 81],
          [65, 76],
          [50, 72],
          [30, 68],
          [15, 69],
          [0, 74],
          [0, 0],
        ],
        strokeColor: ink,
        backgroundColor: "#fce3ed",
        fillStyle: "solid",
        strokeWidth: 2,
        roughness: 0,
      } as Skeleton,
    ]),
    stencil("step", "Process", [shape("rectangle", 0, 0, 140, 64, "#deedff")]),
    stencil("network", "Network switch", [
      shape("rectangle", 0, 0, 139, 42, "#deedff"),
      ...[10, 34, 58, 82, 106].map((x) => shape("rectangle", x, 13, 16, 13, "#ffffff")),
    ]),
    stencil("class", "UML class", [
      shape("rectangle", 0, 0, 160, 105, "#ffffff"),
      line(0, 32, 160, 0),
      line(0, 68, 160, 0),
      caption("Class", 12, 5),
      caption("+ property", 12, 39),
      caption("+ method()", 12, 76),
    ]),
    stencil("process", "Subprocess", [
      shape("rectangle", 0, 0, 138, 66, "#ffead9"),
      line(10, 0, 0, 66),
      line(128, 0, 0, 66),
    ]),
    stencil("terminal", "Terminator", [
      { ...shape("rectangle", 0, 0, 138, 58, "#d9f4e6"), roundness: { type: 3, value: 28 } },
    ]),
    stencil("decision", "Decision", [shape("diamond", 0, 0, 110, 90, "#deedff")]),
  ];
}

export function personalLibrary(userId: string): LibraryPersistenceAdapter {
  const key = `infinicanvas/library/${userId}`;
  return {
    load() {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : { libraryItems: starterLibrary() };
    },
    save(data) {
      localStorage.setItem(key, JSON.stringify(data));
    },
  };
}
