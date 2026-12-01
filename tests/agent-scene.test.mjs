import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("agent drawings are atomic native edits with durable replay, bindings and cursor reads", async (t) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
    import { DurableObject } from "cloudflare:workers";
    import { Scene } from "./worker/scene";
    import { AgentScene } from "./worker/agent-scene";
    export class Board extends DurableObject {
      constructor(ctx,env) {super(ctx,env);this.scene=new Scene(ctx.storage); this.drawing=new AgentScene(ctx.storage,this.scene);}
      async fetch(req) {
        const url=new URL(req.url);
        try {
          if(url.pathname==='/read')return Response.json(this.drawing.read(url.searchParams));
          if(url.pathname==='/raw')return Response.json(this.ctx.storage.sql.exec('SELECT body FROM elements ORDER BY rowid').toArray().map(row=>JSON.parse(row.body)));
          const body=await req.json();
          if(url.pathname==='/human')return Response.json(this.scene.apply(body.elements,{}));
          return Response.json(this.drawing.apply('owner',await this.drawing.prepare(body)));
        } catch(e){return Response.json({error:e.message},{status:e.status||400});}
      }
    }
    export default {fetch(req,env){return env.BOARDS.getByName('diagram').fetch(req);}};
  `,
    },
    bundle: true,
    format: "esm",
    write: false,
    external: ["cloudflare:workers"],
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      compatibilityDate: "2026-11-01",
      script: outputFiles[0].text,
      durableObjects: { BOARDS: { className: "Board", useSQLite: true } },
    }),
  );
  t.after(() => mf.dispose());
  async function call(path, body, status = 200) {
    const resp = await mf.dispatchFetch(
      "https://drawing.test/" + path,
      body === undefined ? {} : { method: "POST", body: JSON.stringify(body) },
    );
    const data = await resp.json();
    assert.equal(resp.status, status, data.error);
    return data;
  }
  const make = (id, type, fields = {}) => ({
    op: "create",
    id,
    type,
    ...fields,
  });
  const draw = (requestId, operations, status) =>
    call("draw", { requestId, operations }, status);
  const raw = async () => new Map((await call("raw")).map((e) => [e.id, e]));
  const batch = [
    make("start", "ellipse", { x: -100_000_000, y: 24, label: "Start" }),
    make("end", "diamond", { x: -99_999_500, y: 24, label: "Decision" }),
    make("edge", "arrow", { fromId: "start", toId: "end" }),
    make("caption", "text", { text: "Status", x: -100_000_000, y: 140 }),
  ];
  const created = await draw("flowchart", batch);
  assert.ok(!created.result.replayed);
  assert.equal(created.changes.length, 6);
  let current = await raw();
  const start = current.get("start"),
    edge = current.get("edge");
  assert.deepEqual(edge.startBinding, { elementId: "start", gap: 0, focus: 0 });
  assert.deepEqual(edge.endBinding, { elementId: "end", gap: 0, focus: 0 });
  assert.equal(edge.x, -99_999_840);
  assert.deepEqual(edge.points, [
    [0, 0],
    [340, 0],
  ]);
  const startLabel = start.boundElements.find((ref) => ref.type === "text").id;
  assert.equal(current.get(startLabel).containerId, "start");
  assert.ok(
    start.boundElements.some(
      (ref) => ref.id === "edge" && ref.type === "arrow",
    ),
  );
  assert.equal(new Set(Array.from(current.values(), (e) => e.index)).size, 6);
  assert.equal(current.get("caption").originalText, "Status");
  const retry = await draw("flowchart", batch);
  assert.ok(retry.result.replayed);
  assert.deepEqual(retry.changes, []);
  await draw("flowchart", [make("different", "text", { text: "Other" })], 409);
  const first = await call("read?limit=2");
  assert.equal(first.elements.length, 2);
  assert.equal(first.elements.find((e) => e.id === "start").label, "Start");
  assert.ok(first.nextCursor > 0);
  const rest = await call("read?cursor=" + first.nextCursor + "&limit=100");
  assert.equal(rest.nextCursor, null);
  assert.equal(
    new Set([...first.elements, ...rest.elements].map((e) => e.id)).size,
    6,
  );
  await draw(
    "atomic",
    [make("must-rollback", "rectangle"), make("edge", "rectangle")],
    409,
  );
  assert.equal((await raw()).has("must-rollback"), false);
  // A collaborator converted the straight line into a native orthogonal arrow.
  await call("human", {
    elements: [
      {
        ...edge,
        version: edge.version + 1,
        versionNonce: 23,
        elbowed: true,
        startBinding: { ...edge.startBinding, fixedPoint: [1, 0.5] },
        endBinding: { ...edge.endBinding, fixedPoint: [0, 0.5] },
      },
    ],
  });
  const moved = await draw("move", [
    {
      op: "update",
      id: "start",
      x: -99_999_900,
      y: -40,
      label: "Begin",
      expectedVersion: start.version,
      expectedVersionNonce: start.versionNonce,
    },
  ]);
  assert.ok(moved.changes.some((e) => e.id === "edge"));
  current = await raw();
  assert.equal(current.get(startLabel).text, "Begin");
  assert.notEqual(current.get("edge").x, edge.x);
  const rerouted = current.get("edge");
  assert.deepEqual(rerouted.startBinding.fixedPoint, [1, 0.5]);
  assert.ok(rerouted.points.length >= 3);
  assert.ok(
    rerouted.points.every(
      ([x, y], i, p) => !i || x === p[i - 1][0] || y === p[i - 1][1],
    ),
  );
  assert.ok(current.get("start").version > start.version);
  await draw(
    "stale",
    [
      {
        op: "update",
        id: "start",
        label: "stale",
        expectedVersion: start.version,
        expectedVersionNonce: start.versionNonce,
      },
    ],
    409,
  );
  const human = {
    ...current.get("start"),
    version: current.get("start").version + 1,
    versionNonce: 9,
    backgroundColor: "#ff0000",
  };
  await call("human", { elements: [human] });
  await draw(
    "wrong-nonce",
    [
      {
        op: "update",
        id: "start",
        x: 0,
        expectedVersion: human.version,
        expectedVersionNonce: 3,
      },
    ],
    409,
  );
  assert.equal((await raw()).get("start").backgroundColor, "#ff0000");
  await draw("erase", [
    { op: "delete", id: "start", expectedVersion: human.version },
  ]);
  current = await raw();
  assert.equal(current.get(startLabel).isDeleted, true);
  assert.equal(current.get("edge").startBinding, null);
  assert.equal(current.get("edge").endBinding.elementId, "end");
  assert.ok(
    !(await call("read")).elements.some(
      (e) => e.id === "start" || e.id === startLabel,
    ),
  );
  await draw("cannot-reuse", [make("start", "rectangle")], 409);
  await draw(
    "bad-type",
    [
      make("bad", "line", {
        points: [
          [1, 0],
          [2, 0],
        ],
      }),
    ],
    400,
  );
});
