import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const site = process.env.INFINICANVAS_TEST_URL || "http://localhost:8787";
const suffix = process.env.INFINICANVAS_TEST_RUN || randomUUID();
const email = (role) => `qa-${role}-${suffix}@example.invalid`;

test("two people can sign up, draw together, discuss, restore, and reopen a private board", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const owner = await browser.newContext({
    baseURL: site,
    viewport: { width: 1360, height: 900 },
  });
  const guest = await browser.newContext({
    baseURL: site,
    viewport: { width: 1280, height: 850 },
  });
  const a = await owner.newPage(),
    b = await guest.newPage();
  a.setDefaultTimeout(15_000);
  b.setDefaultTimeout(15_000);
  const password = randomUUID() + randomUUID();
  let boardId, copyId;
  async function signup(page, role) {
    await page
      .getByRole("button", { name: "Create an account", exact: true })
      .click();
    await page.getByLabel("Email address").fill(email(role));
    await page.locator('input[name="password"]').fill(password);
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click();
  }
  async function closeDialog(page) {
    await page.getByRole("button", { name: "Close dialog" }).click();
  }
  try {
    await a.goto("/");
    await signup(a, "owner");
    await expect(a.getByRole("heading", { name: "My workspace" })).toBeVisible({
      timeout: 20_000,
    });
    await a.getByRole("button", { name: "Flowchart", exact: true }).click();
    await a.getByLabel("Board name").fill("Design review");
    await a
      .getByRole("dialog")
      .getByRole("button", { name: "Create board", exact: true })
      .click();
    await expect(a.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 30_000,
    });
    boardId = new URL(a.url()).pathname.split("/").pop();

    await a.getByRole("button", { name: "Version history" }).click();
    await a.getByLabel("Version name").fill("Initial flowchart");
    await a.getByRole("button", { name: "Save version", exact: true }).click();
    await expect(a.getByText("Version saved.", { exact: true })).toBeVisible();
    await closeDialog(a);

    await a.getByRole("button", { name: "Share", exact: true }).click();
    const share = a.getByRole("dialog");
    await share.locator('input[type="email"]').fill(email("guest"));
    await share.getByRole("button", { name: "Create invite" }).click();
    const invite = await share
      .getByLabel("Private invite for " + email("guest"))
      .inputValue();
    await closeDialog(a);
    await b.goto(invite);
    await signup(b, "guest");
    await b.getByRole("button", { name: "Accept invitation" }).click();
    await expect(b.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 30_000,
    });

    // Observe the receiver's actual websocket, then create a shape through the
    // editor's toolbar and pointer entry points.
    const observer = await b.evaluate(async (id) => {
      const { url } = await (
        await fetch("/api/boards/" + id + "/socket-ticket", { method: "POST" })
      ).json();
      window.testFrames = [];
      window.testSocket = new WebSocket(url);
      return new Promise((resolve) => {
        window.testSocket.onmessage = (e) => {
          const frame = JSON.parse(e.data);
          window.testFrames.push(frame);
          if (frame.type === "snapshot") resolve(frame.elements.length);
        };
      });
    }, boardId);
    expect(observer).toBeGreaterThan(5);
    const canvas = a
      .locator("canvas.excalidraw__canvas.interactive,canvas.interactive")
      .last();
    const box = await canvas.boundingBox();
    expect(box).toBeTruthy();
    await a.bringToFront();
    await a.getByTestId("toolbar-rectangle").locator("..").click();
    await a.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.74);
    await a.mouse.down();
    await a.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.84, {
      steps: 5,
    });
    await a.mouse.up();
    await expect
      .poll(
        () =>
          b.evaluate(() =>
            window.testFrames.some(
              (f) =>
                f.type === "update" &&
                f.elements.some((e) => e.type === "rectangle" && !e.isDeleted),
            ),
          ),
        { timeout: 12_000 },
      )
      .toBe(true);
    await expect(a.locator(".ic-sync")).toHaveText("Saved");

    await b.getByRole("button", { name: "Comments", exact: true }).click();
    await b.getByPlaceholder("Write a comment…").fill("Ready for review");
    await b.getByRole("button", { name: "Post comment" }).click();
    // The compose textarea also contains the draft text until the POST succeeds.
    // Wait for the entry returned by the board before opening it as the owner.
    await expect(
      b
        .locator(".ic-comment-entry")
        .getByText("Ready for review", { exact: true }),
    ).toBeVisible();
    await closeDialog(b);
    await a.getByRole("button", { name: "Comments", exact: true }).click();
    await expect(
      a.getByText("Ready for review", { exact: true }),
    ).toBeVisible();
    await a.getByRole("button", { name: "Resolve", exact: true }).click();
    await expect(a.getByText("Ready for review", { exact: true })).toHaveCount(
      0,
    );
    await closeDialog(a);

    await a.getByRole("button", { name: "Version history" }).click();
    await a.getByRole("button", { name: "Restore", exact: true }).click();
    await a
      .getByRole("button", { name: "Restore version", exact: true })
      .click();
    await expect(
      a.getByText("Version restored.", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        b.evaluate(
          () => window.testFrames.filter((f) => f.type === "snapshot").length,
        ),
      )
      .toBe(2);
    await closeDialog(a);
    await a.reload();
    await expect(a.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 20_000,
    });
    await a.getByRole("button", { name: "Version history" }).click();
    await expect(a.getByText("Before restore", { exact: true })).toBeVisible();
    await closeDialog(a);

    await a.getByRole("button", { name: "Back to workspace" }).click();
    await expect(
      a.getByRole("heading", { name: "Design review", exact: true }),
    ).toBeVisible();
    const thumbnail = await owner.request.get(
      "/api/boards/" + boardId + "/thumbnail",
    );
    await expect(thumbnail).toBeOK();
    await expect(
      a.locator(".ic-board-preview img.is-ready").first(),
    ).toBeVisible();
    expect(thumbnail.headers()["content-type"]).toContain("image/svg+xml");
    await a.getByRole("button", { name: "Actions for Design review" }).click();
    await a.getByRole("button", { name: "Duplicate", exact: true }).click();
    await a
      .getByRole("dialog")
      .getByRole("button", { name: "Create copy" })
      .click();
    await expect(a.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 20_000,
    });
    copyId = new URL(a.url()).pathname.split("/").pop();
    expect(copyId).not.toBe(boardId);
    expect((await guest.request.get("/api/boards/" + copyId)).status()).toBe(
      404,
    );
    const copyComments = await owner.request.get(
      "/api/boards/" + copyId + "/comments",
    );
    expect((await copyComments.json()).comments).toEqual([]);

    const issued = await guest.request.post("/api/account/recovery-code", {
      data: { password },
    });
    expect(issued.ok()).toBe(true);
    const { code } = await issued.json();
    const replacement = randomUUID() + randomUUID();
    expect((await guest.request.post("/api/auth/logout")).ok()).toBe(true);
    expect(
      (
        await guest.request.post("/api/auth/recover", {
          data: { email: email("guest"), code, newPassword: replacement },
        })
      ).ok(),
    ).toBe(true);
    await b.goto("/login");
    await b.getByLabel("Email address").fill(email("guest"));
    await b.locator('input[name="password"]').fill(replacement);
    await b.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(b.getByRole("heading", { name: "My workspace" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      b.getByRole("heading", { name: "Design review", exact: true }),
    ).toBeVisible();
  } finally {
    if (copyId && copyId !== boardId)
      await owner.request.delete("/api/boards/" + copyId);
    if (boardId) await owner.request.delete("/api/boards/" + boardId);
    await owner.close();
    await guest.close();
  }
});
