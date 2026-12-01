import { cp } from "node:fs/promises";

// Keep the editor usable without contacting a third-party font CDN.
await cp("node_modules/@excalidraw/excalidraw/dist/prod/fonts", "dist/fonts", {
  recursive: true,
});
