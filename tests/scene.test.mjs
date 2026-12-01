import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

async function createHarness(t) {
  const worker = `
    import { DurableObject } from "cloudflare:workers";
    import { Scene } from "./worker/scene";
    import { beginSnapshot, snapshotPage } from "./worker/snapshot";
    export class Drawing extends DurableObject {
      constructor(ctx, env) { super(ctx, env); this.scene = new Scene(ctx.storage); }
      async fetch(request) {
        const command = new URL(request.url).pathname;
        const body = await request.json();
        try {
          switch (command) {
            case "/apply": return Response.json(this.scene.apply(body.elements, body.files));
            case "/page": {
              const cursor=body.cursor || beginSnapshot(this.ctx.storage.sql);
              const page=snapshotPage(this.ctx.storage.sql,cursor);
              return Response.json({...page,cursor});
            }
            case "/snapshot": {
              const cursor=beginSnapshot(this.ctx.storage.sql);
              const page=snapshotPage(this.ctx.storage.sql,cursor);
              while (page.more) {
                const next=snapshotPage(this.ctx.storage.sql,cursor);
                page.elements.push(...next.elements); Object.assign(page.files,next.files); page.more=next.more;
              }
              return Response.json({elements:page.elements,files:page.files});
            }
            case "/versions": return Response.json(this.scene.versions());
            case "/size": return Response.json({
              bytes:this.ctx.storage.sql.exec("SELECT bytes FROM scene_size WHERE id=1").one().bytes,
              count:this.ctx.storage.sql.exec("SELECT count(*) AS count FROM elements").one().count
            });
            case "/save": return Response.json(this.scene.saveVersion(body.name, "owner@example.test"));
            case "/restore": this.scene.restore(body.id, "editor@example.test"); return Response.json({});
          }
        } catch (error) { return Response.json({error:error.message}, {status:400}); }
      }
    }
    export default { fetch(req, env) {
      const id = env.DRAWINGS.idFromName(req.headers.get("Board"));
      return env.DRAWINGS.get(id).fetch(req);
    }};
  `;
  const bundle = await build({
    stdin: { contents: worker, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
    external: ["cloudflare:workers"],
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-11-01",
      durableObjects: { DRAWINGS: { className: "Drawing", useSQLite: true } },
    }),
  );
  t.after(() => mf.dispose());
  return function board(name) {
    return async function run(command, body = {}, status = 200) {
      const response = await mf.dispatchFetch(
        "http://drawings.test/" + command,
        {
          method: "POST",
          headers: { Board: name },
          body: JSON.stringify(body),
        },
      );
      const result = await response.json();
      assert.equal(response.status, status, result.error);
      return result;
    };
  };
}

test("Durable Object scene persistence", async (t) => {
  const board = await createHarness(t);
  const box = {
    id: "shape",
    type: "rectangle",
    version: 1,
    versionNonce: 50,
    x: 20,
  };
  const apply = (room, elements, files = {}) =>
    room("apply", { elements, files });

  await t.test(
    "concurrent revisions converge regardless of arrival order or retries",
    async () => {
      const roomA = board("left");
      const roomB = board("right");
      const sameVersion = { ...box, versionNonce: 4, x: 45 };
      await apply(roomA, [box, sameVersion]);
      await apply(roomB, [sameVersion, box]);
      assert.deepEqual(await roomA("snapshot"), await roomB("snapshot"));
      assert.deepEqual((await roomA("snapshot")).elements, [sameVersion]);
      const newer = { ...box, version: 2, versionNonce: 99, x: 99 };
      await apply(roomA, [newer]);
      await apply(roomA, [sameVersion, newer]);
      assert.deepEqual((await roomA("snapshot")).elements, [newer]);
      assert.deepEqual((await roomB("snapshot")).elements, [sameVersion]);
    },
  );

  await t.test(
    "restore preserves deleted objects, rejects stale writes, and saves a redo point",
    async () => {
      const room = board("history");
      await apply(room, [box]);
      const initial = await room("save", { name: "Original" });
      const removed = { ...box, version: 3, isDeleted: true };
      const later = { ...box, id: "second", x: 80 };
      await apply(room, [removed, later]);
      await room("restore", { id: initial.id });
      const restored = (await room("snapshot")).elements;
      assert.equal(restored[0].x, box.x);
      assert.ok(!restored[0].isDeleted);
      assert.ok(restored[0].version > removed.version);
      assert.equal(restored[1].isDeleted, true);
      assert.ok(restored[1].version > later.version);
      await apply(room, [removed, later]);
      assert.deepEqual((await room("snapshot")).elements, restored);
      const [backup] = await room("versions");
      assert.equal(backup.name, "Before restore");
      await room("restore", { id: backup.id });
      const redo = (await room("snapshot")).elements;
      assert.equal(redo[0].isDeleted, true);
      assert.ok(!redo[1].isDeleted);
      assert.ok(redo[1].version > restored[1].version);
    },
  );

  await t.test(
    "invalid elements, oversized elements and malformed images roll back the entire update",
    async () => {
      const room = board("atomic");
      await apply(room, [box]);
      const changed = { ...box, version: 2, x: 42 };
      for (const bad of [
        {
          elements: [changed, { ...box, id: "other", type: "unknown" }],
          files: {},
        },
        {
          elements: [changed, { ...box, id: "bad-group", groupIds: {} }],
          files: {},
        },
        {
          elements: [
            changed,
            {
              ...box,
              id: "bad-point",
              type: "freedraw",
              points: [
                [0, 0],
                [4, null],
              ],
            },
          ],
          files: {},
        },
        {
          elements: [
            changed,
            { ...box, id: "bad-text", type: "text", text: [] },
          ],
          files: {},
        },
        {
          elements: [
            changed,
            { ...box, id: "bad-layer", index: "not an order key" },
          ],
          files: {},
        },
        {
          elements: [
            changed,
            { ...box, id: "oversize", data: "x".repeat(512 * 1024) },
          ],
          files: {},
        },
        {
          elements: [changed],
          files: {
            photo: {
              id: "photo",
              mimeType: "text/html",
              dataURL: "data:text/html;base64,WA==",
            },
          },
        },
      ]) {
        await room("apply", bad, 400);
        assert.deepEqual(await room("snapshot"), {
          elements: [box],
          files: {},
        });
      }
    },
  );

  await t.test(
    "large boards grow beyond 16 MiB and hydrate in bounded pages",
    async () => {
      const room = board("large-board");
      const data = "x".repeat(495000);
      for (let start = 0; start < 40; start += 5) {
        const shapes = Array.from({ length: 5 }, (_, i) => ({
          ...box,
          id: "shape-" + (start + i),
          x: (start + i) % 2 ? 1_500_000 : -1_500_000,
          y: (start + i) * 50,
          data,
        }));
        await apply(room, shapes);
      }
      const size = await room("size");
      assert.ok(size.bytes > 16 * 1024 * 1024);
      let cursor,
        first = true;
      const ids = new Set();
      do {
        const page = await room("page", { cursor });
        assert.ok(Buffer.byteLength(JSON.stringify(page)) < 1024 * 1024);
        page.elements.forEach((e) => ids.add(e.id));
        cursor = page.cursor;
        if (first) {
          await apply(room, [{ ...box, id: "after-start", x: 9_000_000 }]);
          first = false;
        }
        if (!page.more) break;
      } while (true);
      assert.equal(ids.size, 40);
      assert.equal(ids.has("after-start"), false);
      const checkpoint = await room("save", { name: "Across the canvas" });
      await apply(room, [{ ...box, id: "shape-0", version: 2, x: 0 }]);
      await room("restore", { id: checkpoint.id });
      const page = await room("page");
      assert.equal(page.elements[0].x, -1_500_000);
    },
  );

  await t.test(
    "large images survive chunking, retries and version restores",
    async () => {
      const room = board("photos");
      const base64 = Buffer.alloc(1_500_000, 72).toString("base64");
      const file = {
        id: "image-file",
        mimeType: "image/png",
        created: 100,
        dataURL: "data:image/png;base64," + base64,
      };
      const element = { ...box, type: "image", fileId: file.id };
      await apply(room, [element], { [file.id]: file });
      const initial = await room("save", { name: "Photograph" });
      await apply(room, [{ ...element, isDeleted: true, version: 2 }], {
        [file.id]: { ...file, dataURL: "data:image/png;base64,WA==" },
      });
      await room("restore", { id: initial.id });
      const snapshot = await room("snapshot");
      assert.ok(!snapshot.elements[0].isDeleted);
      assert.equal(snapshot.elements[0].fileId, file.id);
      assert.deepEqual(snapshot.files[file.id], file);
    },
  );
});
