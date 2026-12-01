import { convertToExcalidrawElements, FONT_FAMILY } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";

const ink = "#30344a";
const palette = {
  lavender: "#ebe6ff",
  mint: "#d9f4e6",
  peach: "#ffead9",
  blue: "#deedff",
  pink: "#fce3ed",
};
const fontFamily = FONT_FAMILY.Helvetica;

type Shape = "rectangle" | "diamond" | "ellipse";
function node(
  id: string,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  type: Shape = "rectangle",
): ExcalidrawElementSkeleton {
  const boundLabel = { id: `${id}-label`, text, fontFamily, fontSize: 19, strokeColor: ink };
  return {
    type,
    id,
    x,
    y,
    width,
    height,
    backgroundColor: fill,
    strokeColor: ink,
    strokeWidth: 1.5,
    fillStyle: "solid",
    roughness: 0,
    roundness: { type: 3 },
    label: boundLabel,
  };
}

function label(
  id: string,
  text: string,
  x: number,
  y: number,
  fontSize = 32,
): ExcalidrawElementSkeleton {
  return { type: "text", id, text, x, y, fontFamily, fontSize, strokeColor: ink, roughness: 0 };
}

function connector(
  from: string,
  to: string,
  x: number,
  y: number,
  dx: number,
  dy: number,
  arrowhead = true,
): ExcalidrawElementSkeleton {
  return {
    type: "arrow",
    id: `${from}-to-${to}`,
    x,
    y,
    width: Math.abs(dx),
    height: Math.abs(dy),
    points: [
      [0, 0],
      [dx, dy],
    ] as Extract<ExcalidrawElementSkeleton, { type: "arrow" | "line" }>["points"],
    start: { id: from },
    end: { id: to },
    endArrowhead: arrowhead ? "arrow" : null,
    strokeColor: "#667085",
    strokeWidth: 2,
    roughness: 0,
  };
}

const flowchart = [
  label("title", "Request review", 0, 0),
  node("request", "Request", 0, 175, 140, 70, palette.lavender, "ellipse"),
  node("review", "Review request", 210, 175, 175, 70, palette.blue),
  node("decision", "Ready?", 455, 143, 155, 134, palette.peach, "diamond"),
  node("publish", "Publish", 720, 80, 148, 70, palette.mint),
  node("revise", "Revise", 720, 265, 148, 70, palette.pink),
  connector("request", "review", 144, 210, 62, 0),
  connector("review", "decision", 389, 210, 62, 0),
  connector("decision", "publish", 595, 188, 121, -70),
  connector("decision", "revise", 595, 232, 121, 65),
  label("yes", "Yes", 642, 125, 15),
  label("no", "No", 643, 267, 15),
];

const mindmap = [
  label("title", "Project discovery", 0, 0),
  node("idea", "New idea", 300, 165, 185, 105, palette.lavender, "ellipse"),
  node("people", "Who is it for?", 0, 80, 195, 72, palette.blue),
  node("problem", "What problem?", 0, 300, 195, 72, palette.peach),
  node("success", "What is success?", 590, 80, 195, 72, palette.mint),
  node("first", "First experiment", 590, 300, 195, 72, palette.pink),
  connector("idea", "people", 318, 190, -119, -68, false),
  connector("idea", "problem", 318, 245, -119, 82, false),
  connector("idea", "success", 467, 190, 119, -68, false),
  connector("idea", "first", 467, 245, 119, 82, false),
];

const kanban: ExcalidrawElementSkeleton[] = [label("title", "Team board", 0, 0)];
for (const [index, [name, fill, ...cards]] of [
  ["To do", palette.lavender, "Write the brief", "Sketch ideas"],
  ["In progress", palette.peach, "Build a prototype"],
  ["Done", palette.mint, "Set the goal"],
].entries()) {
  const x = index * 290;
  const id = `column-${index}`;
  kanban.push(
    {
      type: "rectangle",
      id,
      x,
      y: 75,
      width: 265,
      height: 380,
      backgroundColor: "#f7f7fb",
      fillStyle: "solid",
      strokeColor: "#d8dbe5",
      strokeWidth: 1,
      roughness: 0,
      roundness: { type: 3 },
      locked: true,
    },
    label(`${id}-heading`, name, x + 20, 100, 23),
  );
  cards.forEach((text, card) =>
    kanban.push(node(`${id}-card-${card}`, text, x + 18, 158 + 92 * card, 229, 73, fill)),
  );
}

const architecture = [
  label("title", "System architecture", 0, 0),
  node("client", "Web client", 0, 160, 160, 76, palette.lavender),
  node("api", "API gateway", 255, 160, 168, 76, palette.blue),
  node("service", "App service", 535, 80, 170, 76, palette.mint),
  node("jobs", "Job queue", 535, 245, 170, 76, palette.peach),
  node("storage", "Storage", 810, 80, 160, 76, palette.pink),
  connector("client", "api", 164, 198, 87, 0),
  connector("api", "service", 427, 181, 104, -61),
  connector("api", "jobs", 427, 214, 104, 67),
  connector("service", "storage", 709, 118, 97, 0),
];

export function buildTemplate(name?: string) {
  const templates: Record<string, ExcalidrawElementSkeleton[]> = {
    flowchart,
    mindmap,
    brainstorm: mindmap,
    kanban,
    architecture,
  };
  return convertToExcalidrawElements(templates[name ?? ""] ?? [], { regenerateIds: false });
}
