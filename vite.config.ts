import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { infiniteElbowCoordinates } from "./scripts/excalidraw-coordinates";

export default defineConfig({
  plugins: [infiniteElbowCoordinates(), react()],
  build: { license: { fileName: "licenses/dependencies.md" } },
  server: { proxy: { "/api": { target: "http://localhost:8787", ws: true } } },
});
