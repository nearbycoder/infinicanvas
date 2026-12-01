import { test, expect } from "@playwright/test";
import {
  auth,
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { randomUUID } from "node:crypto";

test("authorize an agent, draw far from the origin, navigate to its work and revoke access", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const origin = process.env.INFINICANVAS_TEST_URL || "http://localhost:8787";
  const suffix = process.env.INFINICANVAS_TEST_RUN || randomUUID();
  const redirect = "http://127.0.0.1:19463/callback",
    serverUrl = origin + "/mcp",
    name = "MCP workflow " + suffix;
  let info, token, verifier, authorizationUrl, discoveryState;
  const provider = {
    redirectUrl: redirect,
    clientMetadata: {
      client_name: name,
      redirect_uris: [redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => suffix,
    clientInformation: () => info,
    saveClientInformation: (value) => {
      info = value;
    },
    tokens: () => token,
    saveTokens: (value) => {
      token = value;
    },
    codeVerifier: () => verifier,
    saveCodeVerifier: (value) => {
      verifier = value;
    },
    redirectToAuthorization: (url) => {
      authorizationUrl = url;
    },
    discoveryState: () => discoveryState,
    saveDiscoveryState: (value) => {
      discoveryState = value;
    },
  };
  const result = await auth(provider, {
    serverUrl,
    scope: "boards:read boards:write",
  });
  expect(result).toBe("REDIRECT");
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(16_000);
  const client = new Client({
    name: "InfiniCanvas integration check",
    version: "1.0.0",
  });
  let board;
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    expect(
      result.isError,
      result.isError ? JSON.stringify(result.content) : undefined,
    ).toBeFalsy();
    return result.structuredContent;
  };
  try {
    await page.route(redirect + "?**", (route) =>
      route.fulfill({
        body: "Authorization complete",
        contentType: "text/plain",
      }),
    );
    await page.goto(authorizationUrl.href);
    await page
      .getByRole("button", { name: "Create an account", exact: true })
      .click();
    await page
      .getByLabel("Email address")
      .fill("qa-mcp-" + suffix + "@example.invalid");
    await page
      .locator('input[name="password"]')
      .fill(randomUUID() + randomUUID());
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Connect an agent" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Authorize agent" }).click();
    await page.waitForURL(redirect + "?**");
    const callback = new URL(page.url()).searchParams;
    expect(callback.get("state")).toBe(suffix);
    expect(
      await auth(provider, {
        serverUrl,
        authorizationCode: callback.get("code"),
        iss: callback.get("iss"),
      }),
    ).toBe("AUTHORIZED");
    const transport = new StreamableHTTPClientTransport(new URL(serverUrl), {
      requestInit: {
        headers: { Authorization: "Bearer " + token.access_token },
      },
    });
    await client.connect(transport);
    expect((await client.listTools()).tools.map((t) => t.name)).toContain(
      "draw_elements",
    );
    ({ board } = await call("create_board", { title: "Agent drawing test" }));
    await page.goto(board.url);
    await expect(page.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 25_000,
    });
    await call("draw_elements", {
      boardId: board.id,
      requestId: randomUUID(),
      operations: [
        {
          op: "create",
          id: "direction",
          type: "rectangle",
          label: "Distant design",
          x: -1_500_000,
          y: 1_500_000,
          width: 240,
          height: 120,
        },
        {
          op: "create",
          id: "finish",
          type: "ellipse",
          label: "Done",
          x: -1_499_500,
          y: 1_500_000,
        },
        {
          op: "create",
          id: "connector",
          type: "arrow",
          fromId: "direction",
          toId: "finish",
        },
      ],
    });
    const scene = await call("read_board", { boardId: board.id });
    expect(
      scene.elements.some((e) => e.id === "direction" && e.x === -1_500_000),
    ).toBe(true);
    await page.getByRole("button", { name: "Canvas navigator" }).click();
    const objects = page.getByRole("dialog", { name: /canvas navigat/i });
    await expect(
      objects.getByRole("button", { name: /Distant design/i }).first(),
    ).toBeVisible();
    await objects
      .getByRole("button", { name: /Distant design/i })
      .first()
      .click();
    await page.reload();
    await expect(page.locator(".ic-sync")).toHaveText("Saved", {
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "Canvas navigator" }).click();
    const x = Number(await page.getByLabel("Canvas X coordinate").inputValue()),
      y = Number(await page.getByLabel("Canvas Y coordinate").inputValue());
    expect(x).toBeLessThan(-1_499_000);
    expect(y).toBeGreaterThan(1_499_000);
    await page.goto("/agents");
    await expect(
      page.getByRole("heading", { name: "Agent connections", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Revoke " + name, exact: true })
      .click();
    await page
      .getByRole("button", { name: "Revoke access", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Revoke " + name, exact: true }),
    ).toHaveCount(0);
    const revoked = await fetch(serverUrl, {
      headers: { Authorization: "Bearer " + token.access_token },
    });
    expect(revoked.status).toBe(401);
    await page.getByRole("button", { name: "Create personal token" }).click();
    await page.getByLabel("Connection name").fill("Read-only assistant");
    await page.getByLabel("Board access").selectOption("read");
    await page.getByRole("button", { name: "Create token" }).click();
    const personal = await page
      .getByLabel("Personal token", { exact: true })
      .inputValue();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const reader = new Client({ name: "Read-only assistant", version: "1" });
    try {
      await reader.connect(
        new StreamableHTTPClientTransport(new URL(serverUrl), {
          requestInit: { headers: { Authorization: "Bearer " + personal } },
        }),
      );
      const result = await reader.callTool({
        name: "read_board",
        arguments: { boardId: board.id },
      });
      expect(
        result.structuredContent.elements.some(
          (element) => element.id === "direction",
        ),
      ).toBe(true);
      const denied = await fetch(serverUrl, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + personal,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2025-11-25",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "rename_board",
            arguments: { boardId: board.id, title: "Read-only change" },
          },
        }),
      });
      expect(denied.status).toBe(403);
    } finally {
      await reader.close();
    }
    await page
      .getByRole("button", { name: "Revoke Read-only assistant" })
      .click();
    await page
      .getByRole("button", { name: "Revoke access", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Revoke Read-only assistant" }),
    ).toHaveCount(0);
  } finally {
    await client.close().catch(() => {});
    if (board) await context.request.delete("/api/boards/" + board.id);
    await context.close();
  }
});
