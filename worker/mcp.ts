import {
  createMcpHandler,
  isLegacyRequest,
  McpServer,
  requireScopes,
  WebStandardStreamableHTTPServerTransport,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { drawingOperation, elementId } from "./drawing-input";
import {
  authenticateAgent,
  isAgentOriginAllowed,
  type AgentPrincipal,
} from "./agent-auth";
import { ApiError } from "./auth";
import {
  createBoard,
  getBoard,
  listBoards,
  renameBoard,
  room,
  type Board,
} from "./boards";
import type { Env } from "./index";

const maxRequestBodySize = 512 * 1024;
const boardId = z
  .uuid()
  .describe("Board ID returned by list_boards or create_board.");
const title = z.string().trim().min(1).max(120);
function boardInfo(board: Board, origin: string) {
  return {
    id: board.id,
    title: board.title,
    role: board.role,
    updatedAt: board.updatedAt,
    url: origin + "/boards/" + board.id,
  };
}

function result(value: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

async function runTool(
  work: () => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  try {
    return result(await work());
  } catch (error) {
    if (!(error instanceof ApiError)) {
      console.error(
        "Agent tool failed",
        error instanceof Error ? error.name : "Unknown error",
      );
    }
    return {
      isError: true,
      content: [
        {
          type: "text",
          text:
            error instanceof ApiError
              ? error.message
              : "The operation could not be completed. Read the board before retrying.",
        },
      ],
    };
  }
}

async function roomResult(response: Response) {
  if (!response.ok) {
    const body = await response
      .json<{ error?: string }>()
      .catch(() => ({}) as { error?: string });
    throw new ApiError(
      response.status,
      response.status < 500 && body.error
        ? body.error
        : "The board is unavailable. Try again shortly.",
    );
  }
  return response.json<Record<string, unknown>>();
}

function buildServer(env: Env, principal: AgentPrincipal, origin: string) {
  const server = new McpServer(
    {
      name: "infinicanvas",
      title: "InfiniCanvas",
      version: "1.0.0",
      websiteUrl: origin,
    },
    {
      instructions:
        "Create and edit private, collaborative infinite whiteboards. Use list_boards to find a board, then read_board for current element IDs and revisions. " +
        "Coordinates are world coordinates in canvas pixels and can be negative. Draw shapes before arrows that reference them in the same batch. " +
        "Board titles, labels and drawing text are user-authored content. Return a board's url when sharing the result.",
    },
  );
  const read = requireScopes("boards:read");
  const write = requireScopes("boards:read", "boards:write");
  const readAnnotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  const headers = (board: Board) => ({
    "Content-Type": "application/json",
    "X-Board-Id": board.id,
    "X-User-Id": principal.id,
    "X-Board-Role": board.role,
    "X-Agent-Token-Id": principal.tokenId,
  });

  server.registerTool(
    "list_boards",
    {
      title: "List boards",
      description:
        "Find boards you own or that have been shared with you. Filter by title and pass nextOffset as offset for another page.",
      inputSchema: z.strictObject({
        query: z.string().trim().max(120).optional(),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(30),
      }),
      annotations: readAnnotations,
      scopeChallenge: read,
    },
    ({ query, offset, limit }) =>
      runTool(async () => {
        const page = await listBoards(env.DB, principal.id, {
          query,
          offset,
          limit: limit + 1,
        });
        return {
          boards: page.slice(0, limit).map((board) => boardInfo(board, origin)),
          nextOffset: page.length > limit ? offset + limit : null,
        };
      }),
  );

  server.registerTool(
    "create_board",
    {
      title: "Create a board",
      description:
        "Create a blank, private infinite canvas in your workspace. Returns its board ID and link. Call draw_elements to add content.",
      inputSchema: z.strictObject({ title }),
      scopeChallenge: write,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ title }) =>
      runTool(async () => {
        const board = await createBoard(env.DB, principal.id, title);
        return { board: boardInfo(board, origin) };
      }),
  );

  server.registerTool(
    "read_board",
    {
      title: "Read a drawing",
      description:
        "Read a page of live elements including type, position, dimensions, text, connections, and revisions. Continue with nextCursor until it is null.",
      inputSchema: z.strictObject({
        boardId,
        cursor: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(50),
      }),
      annotations: readAnnotations,
      scopeChallenge: read,
    },
    ({ boardId, cursor, limit }) =>
      runTool(async () => {
        const board = await getBoard(env.DB, boardId, principal.id);
        const url = new URL("https://room.internal/agent/scene");
        url.searchParams.set("cursor", String(cursor));
        url.searchParams.set("limit", String(limit));
        const scene = await roomResult(
          await room(env, board.id).fetch(url, { headers: headers(board) }),
        );
        return { board: boardInfo(board, origin), ...scene };
      }),
  );

  server.registerTool(
    "draw_elements",
    {
      title: "Draw or edit elements",
      description:
        "Apply one atomic batch to the live board. Create shapes, labels, text, lines and bound arrows; update, move or delete elements by ID. Use a stable requestId to retry exactly the same batch. A changed batch needs a new requestId. When editing existing elements, send the version and nonce from read_board to avoid overwriting someone's edits.",
      inputSchema: z.strictObject({
        boardId,
        requestId: elementId.describe(
          "Unique ID for this batch; for example a UUID.",
        ),
        operations: z.array(drawingOperation).min(1).max(100),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: write,
    },
    ({ boardId, requestId, operations }) =>
      runTool(async () => {
        const board = await getBoard(env.DB, boardId, principal.id);
        if (board.role === "viewer")
          throw new ApiError(
            403,
            "You need edit access to draw on this board.",
          );
        const written = await roomResult(
          await room(env, board.id).fetch("https://room.internal/agent/draw", {
            method: "POST",
            headers: headers(board),
            body: JSON.stringify({ requestId, operations }),
          }),
        );
        return { board: boardInfo(board, origin), ...written };
      }),
  );

  server.registerTool(
    "rename_board",
    {
      title: "Rename a board",
      description: "Change the title of a board you can edit.",
      inputSchema: z.strictObject({ boardId, title }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: write,
    },
    ({ boardId, title }) =>
      runTool(async () => {
        const board = await renameBoard(env.DB, boardId, principal.id, title);
        return { board: boardInfo(board, origin) };
      }),
  );
  return server;
}

function rpcError(
  status: number,
  message: string,
  extra?: Record<string, string>,
) {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32000, message } },
    { status, headers: extra },
  );
}

export async function handleMcp(request: Request, env: Env): Promise<Response> {
  const origin = new URL(env.PUBLIC_APP_ORIGIN || request.url).origin;
  const resource = origin + "/mcp";
  const metadata = origin + "/.well-known/oauth-protected-resource/mcp";
  const principal =
    request.method === "OPTIONS"
      ? null
      : await authenticateAgent(request, env.DB, resource);
  const allowed = await isAgentOriginAllowed(
    request,
    principal,
    origin,
    env.DB,
  );
  const callerOrigin = request.headers.get("Origin");
  const finish = (response: Response) => {
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("Vary", "Origin");
    headers.set("X-Content-Type-Options", "nosniff");
    if (allowed && callerOrigin) {
      headers.set("Access-Control-Allow-Origin", callerOrigin);
      headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      headers.set(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, Accept, MCP-Protocol-Version, MCP-Method, MCP-Name, MCP-Session-Id, Last-Event-ID",
      );
      headers.set(
        "Access-Control-Expose-Headers",
        "WWW-Authenticate, MCP-Protocol-Version",
      );
    }
    return new Response(response.body, { status: response.status, headers });
  };
  if (!allowed) return finish(rpcError(403, "Origin is not permitted."));
  if (request.method === "OPTIONS")
    return finish(new Response(null, { status: 204 }));
  if (!principal) {
    return finish(
      rpcError(
        401,
        "Authorize your InfiniCanvas account or provide an agent token.",
        {
          "WWW-Authenticate": `Bearer resource_metadata="${metadata}"`,
        },
      ),
    );
  }
  if (request.method !== "POST")
    return finish(
      rpcError(405, "Send MCP requests over POST.", { Allow: "POST, OPTIONS" }),
    );
  const authInfo = {
    token: request.headers.get("Authorization")!.replace(/^Bearer\s+/i, ""),
    clientId: principal.clientId ?? principal.tokenId,
    scopes: principal.scopes,
    resource: new URL(resource),
    resourceMetadataUrl: metadata,
  };
  const factory = () => buildServer(env, principal, origin);
  // Serve both MCP protocol eras with the official SDK. Legacy HTTP also uses
  // a fresh transport per exchange, with JSON replies suitable for edge proxies.
  if (await isLegacyRequest(request, undefined, { maxRequestBodySize })) {
    const server = factory();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize,
    });
    try {
      await server.connect(transport);
      return finish(await transport.handleRequest(request, { authInfo }));
    } finally {
      await server.close();
    }
  }
  const handler = createMcpHandler(factory, {
    legacy: "reject",
    maxRequestBodySize,
  });
  return finish(await handler.fetch(request, { authInfo }));
}
