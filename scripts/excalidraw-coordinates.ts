import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import type { Plugin } from "vite";

// The MIT editor's elbow router clamps its world position AND each local point
// to one million units before it computes segments. Only these checked call
// sites change. Ordinary drawing, grid routing, loop repair and finite-range
// guards still use the upstream implementation. npm packages stay untouched.
const variants = [
  {
    dir: "dev",
    file: "chunk-4FTI6OG3.js",
    sha: "3cfe278cb537fde73b42bbd4697b392946517d3dc02d3f3cf8487d8476f63ba2",
    sites: [
      "var MAX_POS = 1e6;",
      "pointFrom(clamp(x, -1e6, 1e6), clamp(y, -1e6, 1e6))",
      "x: clamp(offsetX, -1e6, 1e6),",
      "y: clamp(offsetY, -1e6, 1e6),",
      "Math.abs(point[0]) <= 1e6 && Math.abs(point[1]) <= 1e6",
      "Math.abs(rx) > 1e6 || Math.abs(ry) > 1e6",
    ],
  },
  {
    dir: "prod",
    file: "chunk-K2UTITRG.js",
    sha: "72b54e8e9b3c17c69f1dd5e40203bfaed62313bc611b86ecb8a1625a12562e51",
    sites: [
      "ge=1e6,Pi=",
      "u(se(s,-1e6,1e6),se(d,-1e6,1e6))",
      "x:se(o,-1e6,1e6),y:se(i,-1e6,1e6),fixedSegments:",
      "Math.abs(d[0])<=1e6&&Math.abs(d[1])<=1e6",
      "Math.abs(d)>1e6||Math.abs(c)>1e6",
    ],
  },
] as const;

export function infiniteElbowCoordinates(): Plugin {
  const require = createRequire(import.meta.url);
  const dist = dirname(dirname(require.resolve("@excalidraw/excalidraw")));
  const meta = JSON.parse(
    readFileSync(join(dist, "..", "package.json"), "utf8"),
  );
  if (meta.version !== "0.18.1")
    throw new Error(
      "Review the elbow-router coordinate patch for the new Excalidraw version.",
    );
  const patched = new Map<string, string>();
  for (const variant of variants) {
    const path = join(dist, variant.dir, variant.file);
    let code = readFileSync(path, "utf8");
    if (createHash("sha256").update(code).digest("hex") !== variant.sha)
      throw new Error(
        `Unexpected contents of ${variant.file}; review elbow-router patch.`,
      );
    for (const site of variant.sites) {
      if (
        code.indexOf(site) < 0 ||
        code.indexOf(site) !== code.lastIndexOf(site)
      )
        throw new Error(
          `Missing or ambiguous elbow routing site in ${variant.file}.`,
        );
      code = code.replace(
        site,
        site.replaceAll("1e6", "Number.MAX_SAFE_INTEGER"),
      );
    }
    patched.set(path.replaceAll("\\", "/"), code);
  }
  return {
    name: "infinicanvas-elbow-coordinates",
    enforce: "pre",
    // Vite development normally prebundles this dependency with esbuild.
    config: () => ({
      optimizeDeps: {
        esbuildOptions: {
          plugins: [
            {
              name: "infinicanvas-elbow-coordinates",
              setup(build) {
                build.onLoad(
                  { filter: /chunk-(4FTI6OG3|K2UTITRG)\.js$/ },
                  (args) => {
                    const contents = patched.get(
                      args.path.replaceAll("\\", "/"),
                    );
                    if (contents !== undefined)
                      return {
                        contents,
                        loader: "js",
                        resolveDir: dirname(args.path),
                      };
                  },
                );
              },
            },
          ],
        },
      },
    }),
    // Production Rollup and unoptimized dev imports use the same checked code.
    load(id) {
      if (basename(id).startsWith("chunk-"))
        return patched.get(id.replaceAll("\\", "/"));
    },
  };
}
