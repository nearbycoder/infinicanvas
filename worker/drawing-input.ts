import { z } from "zod";

export const elementId = z
  .string()
  .min(1)
  .max(160)
  .refine(
    (value) => !["__proto__", "constructor", "prototype"].includes(value),
    "Choose a different element ID.",
  );
const color = z
  .string()
  .regex(/^(?:transparent|#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8}))$/i);
const point = z.tuple([z.number(), z.number()]);
export const drawingOperation = z.strictObject({
  op: z.enum(["create", "update", "delete"]),
  id: elementId.describe(
    "Choose a unique ID when creating an element. Reuse its ID to edit or delete it.",
  ),
  type: z
    .enum(["rectangle", "ellipse", "diamond", "text", "line", "arrow"])
    .optional()
    .describe("Required for create."),
  x: z
    .number()
    .optional()
    .describe("World X coordinate, increasing to the right."),
  y: z.number().optional().describe("World Y coordinate, increasing downward."),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  text: z.string().max(4096).optional().describe("Content of a text element."),
  label: z
    .string()
    .max(4096)
    .optional()
    .describe(
      "Centered label inside a rectangle, ellipse, or diamond. Empty text clears the label.",
    ),
  fontSize: z.number().min(1).max(512).optional(),
  strokeColor: color.optional().describe("Hex color or transparent."),
  backgroundColor: color.optional().describe("Hex fill color or transparent."),
  strokeWidth: z.number().min(0).max(32).optional(),
  points: z
    .array(point)
    .min(2)
    .max(1024)
    .optional()
    .describe("Line/arrow points relative to (x,y), starting at [0,0]."),
  fromId: elementId
    .nullable()
    .optional()
    .describe("Bind the start of an arrow to this shape; null detaches it."),
  toId: elementId
    .nullable()
    .optional()
    .describe("Bind the end of an arrow to this shape; null detaches it."),
  expectedVersion: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Version from read_board; use with expectedVersionNonce to detect concurrent changes.",
    ),
  expectedVersionNonce: z.number().int().optional(),
});

export type DrawingOperation = z.infer<typeof drawingOperation>;
