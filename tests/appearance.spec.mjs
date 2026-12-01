import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = process.env.INFINICANVAS_TEST_URL || "http://localhost:8787";
const suffix = process.env.INFINICANVAS_TEST_RUN || randomUUID();

function luminance(hex) {
  const [r, g, b] = hex
    .match(/^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i)
    .slice(1)
    .map((channel) => parseInt(channel, 16) / 255)
    .map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

async function openAppearance(page) {
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  return page.getByRole("dialog", { name: "Appearance", exact: true });
}

async function select(dialog, name) {
  const radio = dialog.getByRole("radio", { name, exact: true });
  await radio.focus();
  await radio.press("Space");
  await expect(radio).toBeChecked();
}

async function scene(page, boardId) {
  return page.evaluate(async (id) => {
    const response = await fetch("/api/boards/" + id + "/socket-ticket", {
      method: "POST",
    });
    if (!response.ok) throw Error("Could not open board snapshot");
    const { url } = await response.json();
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.onerror = () => reject(Error("Could not load drawing"));
      socket.onmessage = ({ data }) => {
        const packet = JSON.parse(data);
        if (packet.type !== "snapshot") return;
        socket.close();
        resolve(
          packet.elements.map((e) => [
            e.id,
            e.version,
            e.versionNonce,
            e.strokeColor,
            e.backgroundColor,
            e.x,
            e.y,
          ]),
        );
      };
    });
  }, boardId);
}

test("all twenty palettes support light and dark, keyboard selection, and system changes on a phone", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 844 },
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await page.goto("/");
    const dialog = await openAppearance(page);
    const choices = dialog
      .getByRole("radiogroup", { name: "Palette" })
      .getByRole("radio");
    await expect(choices).toHaveCount(20);
    const ids = new Set();
    const papers = new Set();
    for (const mode of ["Light", "Dark"]) {
      await select(dialog, mode);
      for (const radio of await choices.all()) {
        await radio.focus();
        await radio.press("Space");
        await expect(radio).toBeChecked();
        const appearance = await page.evaluate(() => {
          const root = document.documentElement;
          const style = getComputedStyle(root);
          const color = (name) => style.getPropertyValue("--ic-" + name).trim();
          return {
            palette: root.dataset.palette,
            mode: root.dataset.mode,
            paper: color("paper"),
            pairs: [
              ["ink", "paper"],
              ["muted", "surface"],
              ["accent", "tint"],
              ["on-accent", "accent"],
              ["on-danger", "danger"],
            ].map(([fg, bg]) => [fg + " on " + bg, color(fg), color(bg)]),
          };
        });
        expect(appearance.mode).toBe(mode.toLowerCase());
        for (const [label, fg, bg] of appearance.pairs) {
          const [low, high] = [luminance(fg), luminance(bg)].sort(
            (a, b) => a - b,
          );
          expect(
            (high + 0.05) / (low + 0.05),
            appearance.palette + " " + mode + " " + label,
          ).toBeGreaterThanOrEqual(4.5);
        }
        ids.add(appearance.palette);
        papers.add(appearance.paper);
      }
    }
    expect(ids.size).toBe(20);
    expect(papers.size).toBe(40);
    await select(dialog, "Tidepool");
    await select(dialog, "System");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
    await select(dialog, "Light");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-palette",
      "tidepool",
    );
    await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  } finally {
    await context.close();
  }
});

test("account appearance follows a second device and switching themes in an open board preserves its drawing", async ({
  browser,
}) => {
  test.setTimeout(100_000);
  const owner = await browser.newContext({ baseURL: origin });
  const otherDevice = await browser.newContext({
    baseURL: origin,
    colorScheme: "light",
  });
  const email = "qa-appearance-" + suffix + "@example.invalid";
  const password = randomUUID() + randomUUID();
  const path = "/api/account/appearance";
  const headers = { Origin: origin };
  let id;
  try {
    const signup = await owner.request.post("/api/auth/signup", {
      headers,
      data: { email, password },
    });
    expect(signup.status()).toBe(201);
    expect(await (await owner.request.get(path)).json()).toEqual({
      appearance: null,
    });
    expect(
      (
        await owner.request.put(path, {
          headers,
          data: { palette: "unknown", mode: "dark" },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await owner.request.put(path, {
          headers: { ...headers, "X-InfiniCanvas-Account": "another-account" },
          data: { palette: "studio", mode: "dark" },
        })
      ).status(),
    ).toBe(409);
    expect((await otherDevice.request.get(path)).status()).toBe(401);
    const page = await owner.newPage();
    await page.goto("/");
    let dialog = await openAppearance(page);
    await select(dialog, "Blueprint");
    await select(dialog, "Dark");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect
      .poll(
        async () => (await (await owner.request.get(path)).json()).appearance,
      )
      .toEqual({ palette: "blueprint", mode: "dark" });

    const login = await otherDevice.request.post("/api/auth/login", {
      headers,
      data: { email, password },
    });
    expect(login.status()).toBe(200);
    const second = await otherDevice.newPage();
    await second.goto("/");
    await expect(second.locator("html")).toHaveAttribute(
      "data-palette",
      "blueprint",
    );
    await expect(second.locator("html")).toHaveAttribute("data-mode", "dark");

    const created = await owner.request.post("/api/boards", {
      headers,
      data: { title: "Theme verification", template: "flowchart" },
    });
    expect(created.status()).toBe(201);
    id = (await created.json()).board.id;
    await page.goto("/boards/" + id);
    await expect(page.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 25000,
    });
    await expect(page.locator(".excalidraw.theme--dark")).toBeVisible();
    let before;
    await expect
      .poll(async () => (before = await scene(page, id)).length)
      .toBeGreaterThan(1);
    dialog = await openAppearance(page);
    await select(dialog, "Saffron");
    await select(dialog, "Light");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.locator(".excalidraw.theme--dark")).toHaveCount(0);
    await expect(page.locator(".ic-sync")).toHaveText("Saved");
    expect(await scene(page, id)).toEqual(before);
    await expect
      .poll(
        async () => (await (await owner.request.get(path)).json()).appearance,
      )
      .toEqual({ palette: "saffron", mode: "light" });
    await second.reload();
    await expect(second.locator("html")).toHaveAttribute(
      "data-palette",
      "saffron",
    );
    await expect(second.locator("html")).toHaveAttribute("data-mode", "light");
    const sibling = await otherDevice.newPage();
    await sibling.goto("/");
    await expect(sibling.locator("html")).toHaveAttribute(
      "data-palette",
      "saffron",
    );
    await otherDevice.setOffline(true);
    try {
      dialog = await openAppearance(second);
      await select(dialog, "Graphite");
      await select(dialog, "Dark");
      await expect(sibling.locator("html")).toHaveAttribute(
        "data-palette",
        "graphite",
      );
      await expect(sibling.locator("html")).toHaveAttribute(
        "data-mode",
        "dark",
      );
      await expect(dialog.getByRole("status")).toContainText("sync pending");
      await dialog.getByRole("button", { name: "Done" }).click();
    } finally {
      await otherDevice.setOffline(false);
    }
    await expect
      .poll(
        async () => (await (await owner.request.get(path)).json()).appearance,
      )
      .toEqual({ palette: "graphite", mode: "dark" });
    await second.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(
      second.getByRole("heading", { name: "Welcome back" }),
    ).toBeVisible();
    await expect(second.locator("html")).toHaveAttribute(
      "data-palette",
      "studio",
    );
  } finally {
    if (id) await owner.request.delete("/api/boards/" + id, { headers });
    await owner.close();
    await otherDevice.close();
  }
});
