import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const site = process.env.INFINICANVAS_TEST_URL || "http://localhost:8787";

test("distant drawing regions, viewport persistence, and paged large-board sync", async ({
  browser,
}) => {
  test.setTimeout(120000);
  const context = await browser.newContext({
    baseURL: site,
    viewport: { width: 1280, height: 820 },
  });
  const page = await context.newPage();
  const faults = [];
  page.on("pageerror", (e) => faults.push(e.message));
  let id;
  try {
    const account = await context.request.post("/api/auth/signup", {
      headers: { Origin: site },
      data: {
        email: `qa-infinite-${process.env.INFINICANVAS_TEST_RUN || randomUUID()}@example.invalid`,
        password: randomUUID() + randomUUID(),
      },
    });
    expect(account.status()).toBe(201);
    const response = await context.request.post("/api/boards", {
      headers: { Origin: site },
      data: { title: "Far apart", template: "blank" },
    });
    expect(response.status()).toBe(201);
    id = (await response.json()).board.id;
    await page.goto(`/boards/${id}`);
    const status = page.locator(".ic-sync");
    await expect(status).toHaveText("Saved", { timeout: 25000 });
    const navigate = () =>
      page.getByRole("button", { name: "Canvas navigator" }).click();
    async function jump(x, y) {
      await navigate();
      await page.getByLabel("Canvas X coordinate").fill(String(x));
      await page.getByLabel("Canvas Y coordinate").fill(String(y));
      await page.getByRole("button", { name: "Go", exact: true }).click();
    }
    async function draw(kind) {
      await page
        .getByTestId("toolbar-" + kind)
        .locator("..")
        .click();
      const area = await page.locator("canvas.interactive").boundingBox();
      expect(area?.height).toBeGreaterThan(400);
      const x = area.x + area.width * 0.55,
        y = area.y + area.height * 0.6;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 85, y + 65, { steps: 6 });
      await page.mouse.up();
      await page.keyboard.press("Escape");
      await expect(status).toHaveText("Saved");
    }
    await jump(-1500000, -1100000);
    await draw("rectangle");
    await jump(2000000, 1400000);
    await draw("ellipse");
    await page.getByTestId("toolbar-arrow").locator("..").click();
    await page.getByTestId("elbow-arrow").locator("..").click();
    const area = await page.locator("canvas.interactive").boundingBox();
    await page.mouse.move(
      area.x + area.width * 0.49,
      area.y + area.height * 0.5,
    );
    await page.mouse.down();
    await page.mouse.move(
      area.x + area.width * 0.58,
      area.y + area.height * 0.58,
      { steps: 7 },
    );
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await expect(status).toHaveText("Saved");
    await page.reload();
    await expect(status).toHaveText("Saved", { timeout: 15000 });
    await navigate();
    await expect(page.getByLabel("Canvas X coordinate")).toHaveValue("2000000");
    await expect(page.getByLabel("Canvas Y coordinate")).toHaveValue("1400000");
    await page.getByRole("button", { name: "Fit drawing" }).click();
    await navigate();
    await page
      .getByRole("searchbox", { name: "Find an object" })
      .fill("rectangle");
    await page.locator(".canvas-nav-objects button").click();
    await navigate();
    expect(
      Number(await page.getByLabel("Canvas X coordinate").inputValue()),
    ).toBeLessThan(-1499000);
    await page.getByRole("button", { name: "Go to origin" }).click();
    await navigate();
    await expect(page.getByLabel("Canvas X coordinate")).toHaveValue("0");
    await page.getByRole("button", { name: "Close navigation" }).click();

    const observed = await page.evaluate(async (boardId) => {
      const path = "/api/boards/" + boardId;
      const open = async (paged = true) => {
        const { url } = await (
          await fetch(path + "/socket-ticket", { method: "POST" })
        ).json();
        const u = new URL(url);
        if (paged) u.searchParams.set("sync", "2");
        const ws = new WebSocket(u);
        const backlog = [],
          waiting = [];
        ws.onmessage = (e) => {
          const data = JSON.parse(e.data);
          if (waiting.length) waiting.shift()(data);
          else backlog.push(data);
        };
        const next = () =>
          backlog.length
            ? Promise.resolve(backlog.shift())
            : new Promise((resolve) => waiting.push(resolve));
        return { ws, next };
      };
      async function receiveScene(peer, onPage) {
        let count = 0,
          maxFrame = 0;
        const ids = [];
        let distantElbow = false;
        while (true) {
          const m = await peer.next();
          if (m.type === "update") {
            ids.push(...m.elements.map((e) => e.id));
            continue;
          }
          if (m.type !== "snapshot") continue;
          const size = new Blob([JSON.stringify(m)]).size;
          maxFrame = Math.max(maxFrame, size);
          if (
            m.elements.some(
              (e) =>
                e.type === "arrow" &&
                e.elbowed &&
                e.x > 1500000 &&
                e.y > 1100000 &&
                e.points.length >= 2,
            )
          )
            distantElbow = true;
          ids.push(...m.elements.map((e) => e.id));
          if (!m.more) return { ids, count, maxFrame, distantElbow };
          count++;
          if (onPage) await onPage(count, m);
          peer.ws.send(
            JSON.stringify({ type: "snapshot-next", snapshotId: m.snapshotId }),
          );
        }
      }
      const writer = await open();
      const initial = await receiveScene(writer);
      const payload = "0".repeat(470000);
      const shape = (id, x) => ({
        type: "rectangle",
        id,
        version: 1,
        versionNonce: 7,
        index: null,
        x,
        y: 300,
        width: 35,
        height: 20,
        customData: { payload },
      });
      async function send(elements) {
        const requestId = crypto.randomUUID();
        writer.ws.send(
          JSON.stringify({ type: "update", elements, files: {}, requestId }),
        );
        for (;;) {
          const m = await writer.next();
          if (m.type === "error") throw new Error(m.message);
          if (m.type === "ack" && m.requestId === requestId) return;
        }
      }
      for (let i = 0; i < 40; i += 5)
        await send(
          Array.from({ length: 5 }, (_, j) =>
            shape("seed-" + (i + j), 100 * (i + j)),
          ),
        );
      const reader = await open();
      const snapshot = await receiveScene(reader, async (page) => {
        if (page === 2) await send([shape("during-sync", 10000000)]);
      });
      const old = await open(false);
      const legacyClose = await new Promise((resolve) => {
        old.ws.onclose = (event) => resolve(event.code);
      });
      reader.ws.close();
      writer.ws.close();
      return {
        legacyClose,
        distantElbow: initial.distantElbow,
        count: new Set(snapshot.ids).size,
        maxFrame: snapshot.maxFrame,
        pages: snapshot.count,
        interleaved: snapshot.ids.includes("during-sync"),
      };
    }, id);
    expect(observed.legacyClose).toBe(4410);
    expect(observed.distantElbow).toBe(true);
    expect(observed.count).toBe(44);
    expect(observed.interleaved).toBe(true);
    expect(observed.pages).toBeGreaterThan(30);
    expect(observed.maxFrame).toBeLessThan(1024 * 1024);
    await page.reload();
    await expect(status).toHaveText("Saved", { timeout: 20000 });
    await navigate();
    await page
      .getByRole("searchbox", { name: "Find an object" })
      .fill("rectangle");
    await expect(page.locator(".canvas-nav-pages")).toContainText("42");
    expect(faults).toEqual([]);
  } finally {
    if (id)
      await context.request
        .delete(`/api/boards/${id}`, { headers: { Origin: site } })
        .catch(() => {});
    await context.close();
  }
});
