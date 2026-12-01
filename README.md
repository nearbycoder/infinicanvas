# InfiniCanvas

InfiniCanvas is a collaborative infinite whiteboard for people and their AI agents. Sketch by hand, lay out a product flow, or ask an agent to turn a written process into a diagram. Everyone works on the same editable shapes and connectors.

[Open InfiniCanvas](https://infinicanvas.click) · [Connect an agent](#connect-an-agent-with-mcp) · [Run locally](#run-locally) · [Architecture](#architecture)

![The Release playbook open in InfiniCanvas, with labeled shapes and arrows mapping a release decision and its revision loop.](docs/images/editor.png)

An agent drew this release map through MCP. A teammate can open it in the browser, move the decision diamond, or leave a comment on the rollout plan.

## Start a board

1. Create an account with an email address and password. In **My workspace**, choose **New board** for a blank canvas, or start with a **Flowchart**, **Mind map**, **Kanban**, or **Architecture** template.
2. Give the board a name and choose **Create board**. On a flowchart, drag a process box to a new position and watch its bound arrows follow.
3. Return to the workspace using the InfiniCanvas mark in the editor. Find the board by name or thumbnail, switch between grid and list views, or use its actions menu to **Duplicate** it into a private copy.

![The workspace with the five board starters, drawing thumbnails, board search, and navigation for shared boards and agent connections.](docs/images/workspace.png)

**Account recovery.** Open **Account settings** and generate a single-use recovery code to keep in your password manager. If you forget your password, choose **Reset password** on the sign-in page and enter that code. A password reset consumes the code and signs out existing sessions.

## Draw and find your way

| To | In the editor |
| --- | --- |
| Sketch or diagram | Draw freehand or use shapes, text, images, and arrows. Group related elements, align them, or put a group of ideas inside a frame. |
| Move across a large board | Hold **Space** and drag to pan. Pinch or use **Ctrl/⌘ + scroll** to zoom. You can draw in any direction, including at negative coordinates. |
| Find a distant idea | Open **Navigate** to search for an object, click the overview map, or enter world coordinates. **Fit drawing** shows the whole scene. **Go to origin** returns to `(0, 0)`. |
| Start from existing work | Use the editor menu to load an editable Excalidraw file or choose **Insert Mermaid diagram**. The library holds reusable drawing symbols. |
| Take work elsewhere | Save an editable Excalidraw file for later changes, or export a PNG or SVG for a document or presentation. |

The editor remembers the camera position and zoom for each board in that browser. If the connection drops while a board is open, pending edits are kept in IndexedDB for that user and board and retried on reconnection. The toolbar shows when changes are **Saved**.

## Collaborate and keep versions

Boards start private. As the owner, open **Share**, enter your teammate’s email, select **Editor** or **Viewer**, and choose **Create invite**. Copy the invitation link and send it to them. They sign in with the matching email and select **Accept invitation**. An unused invitation expires after seven days.

| Role | What they can do |
| --- | --- |
| Viewer | Open the drawing, inspect versions, make a private copy, and participate in comment threads. Viewers can resolve or reopen their own threads. |
| Editor | Also draw, rename the board, save or restore versions, and resolve or reopen other threads. |
| Owner | Also manage invitations, change or revoke access, and delete the board. |

Collaborators see each other’s cursors and edits live. Open **Comments** to leave feedback, reply, or resolve a discussion. Before a review or a major change, open **History**, name the checkpoint, and choose **Save version**. Restoring a version updates the drawing for everyone and saves the current drawing as a backup first. The board keeps its twelve most recent versions, including restore backups.

![A dark-mode review of the Release playbook, with a saved comment thread and a teammate’s reply.](docs/images/collaboration.png)

## Appearance

Open **Appearance** on the sign-in screen, in the workspace, or in the editor toolbar. Each of the **20 palettes** has a light and a dark version. Choose **System** to let the palette follow your device. A signed-in choice follows you across devices, and each collaborator can choose their own appearance. The colors saved in the drawing stay the same.

![The Appearance picker showing all 20 palette previews and the System, Light, and Dark controls.](docs/images/appearance.png)

## Connect an agent with MCP

Add `https://infinicanvas.click/mcp` to a client that supports remote **Model Context Protocol (MCP)** servers using **Streamable HTTP**. When the client opens InfiniCanvas, sign in and grant read-only or read-and-edit access. The agent can work on the boards your account can access, within the role you hold on each board.

In Codex CLI, register the server and start the sign-in flow.

```sh
codex mcp add infinicanvas --url https://infinicanvas.click/mcp
codex mcp login infinicanvas
```

Once connected, try asking your agent to draw a flow.

> Create a board called Release flow. Draw rectangles labeled Plan and Ship with a bound arrow between them. Give me the board link so I can move the boxes and keep drawing.

| MCP tool | What it returns or changes |
| --- | --- |
| `list_boards` | Search accessible boards by title. Pass the returned `nextOffset` as `offset` to continue. |
| `create_board` | Create a blank private board and return its ID and browser URL. |
| `read_board` | Read drawing objects, IDs, and revisions. Pass `nextCursor` as `cursor` for the next page. |
| `draw_elements` | Create, update, or delete rectangles, ellipses, diamonds, text, lines, and arrows in one atomic batch of up to 100 operations. |
| `rename_board` | Change the title of a board where the account has edit access. |

<details>
<summary>Example tool arguments for drawing a connected flow</summary>

Pass the following arguments to `draw_elements`, replacing `<board UUID>` with the ID returned by `create_board`. The arrow refers to the two shapes by ID so it stays attached when someone moves them.

```json
{
  "boardId": "<board UUID>",
  "requestId": "release-flow-1",
  "operations": [
    { "op": "create", "id": "plan", "type": "rectangle", "label": "Plan", "x": 0, "y": 0 },
    { "op": "create", "id": "ship", "type": "rectangle", "label": "Ship", "x": 320, "y": 0 },
    { "op": "create", "id": "plan-to-ship", "type": "arrow", "fromId": "plan", "toId": "ship" }
  ]
}
```

Retry the same batch with the same request ID. The board retains retry receipts for seven days. When modifying someone’s existing work, read it first and include `expectedVersion` and `expectedVersionNonce` on an update or delete to detect an intervening edit.

</details>

The OAuth server supports dynamic client registration, S256 PKCE, and rotating refresh tokens. For a client that uses a static bearer token, choose **Create personal token** in **Agent connections**, give it a name and an access level, and put it in the client’s secret settings as an `Authorization: Bearer <token>` header. Personal tokens expire after 90 days. You can revoke an individual connection at any time. Changing or recovering the account password revokes all its agent connections. [Manage agent connections](https://infinicanvas.click/agents)

## Run locally

Use Node.js **22.12 or newer** and npm. Clone the repository and start the development server.

```sh
git clone https://github.com/nearbycoder/infinicanvas.git
cd infinicanvas
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

Open [localhost:8787](http://localhost:8787) and create a local account. The dev command builds the frontend, applies migrations to a local D1 database, and starts Wrangler with local Durable Objects. Wrangler keeps this development data under `.wrangler/`. The local MCP endpoint is `http://localhost:8787/mcp`.

For frontend hot reload, set `PUBLIC_APP_ORIGIN="http://localhost:5173"` in `.dev.vars`, restart Wrangler, and run `npm run dev:ui` in a second terminal. Open [localhost:5173](http://localhost:5173) for the UI. For full-stack MCP/OAuth testing, use the default `localhost:8787` configuration.

| Check | Command |
| --- | --- |
| Type-check the React app and Worker | `npm run typecheck` |
| Run Worker, Durable Object, OAuth, and MCP integration tests | `npm test` |
| Build the frontend and bundle local editor fonts | `npm run build` |
| Run browser workflows against the local server | `npx playwright install chromium`, then `npm run test:e2e` |

The browser suite exercises two-person collaboration, account theme sync, agent authorization and revocation, and reopening a board larger than 16 MiB while another editor is drawing.

## Architecture

```mermaid
flowchart LR
    Browser["Browser · React and Excalidraw"] -->|"App and HTTPS API"| Edge["Vercel"]
    Agent["MCP client"] -->|"Streamable HTTP and OAuth"| Edge
    Edge -->|"Forward API requests"| Worker["Cloudflare Worker"]
    Browser -->|"WebSocket with one-use ticket"| Worker
    Worker -->|"Accounts, board list, access"| D1["Cloudflare D1"]
    Worker -->|"Route by board ID"| Room["One Durable Object per board"]
    Room --> Store["Board-local SQLite"]
```

- **Accounts and access.** D1 stores salted password hashes, hashed sessions and invitation tokens, board metadata, membership, appearance preferences, and agent grants. The Worker authenticates the caller before opening a board or serving an MCP tool. [Worker entry point](worker/index.ts) · [Database migrations](migrations/)
- **Live editing.** The browser obtains a one-use ticket for a direct WebSocket connection to the Worker. Each board’s SQLite-backed Durable Object persists drawing changes, checks revisions, and broadcasts accepted edits over hibernatable WebSockets. Browser edits and MCP drawing batches use the same board storage. [Board room](worker/room.ts) · [MCP tools](worker/mcp.ts)
- **Large drawings.** Joining clients load the scene in pages while live updates continue. The browser holds the loaded scene in memory. Available memory, numeric precision at extreme coordinates, and the Durable Object storage quota set practical limits. Individual images can be up to 2 MiB, serialized elements up to 512 KiB, and each board can hold 500 comments and replies in total. [Scene storage](worker/scene.ts) · [Cloudflare storage limits](https://developers.cloudflare.com/durable-objects/platform/limits/)

### Deploy your own instance

The checked-in configuration names the published InfiniCanvas resources. Point your copy at your own infrastructure before deploying.

1. Create a Cloudflare D1 database with `npx wrangler d1 create <database-name>`. Set the database name and ID for the `DB` binding in [wrangler.jsonc](wrangler.jsonc). Choose your Worker name and set `PUBLIC_APP_ORIGIN` to the public app origin and `PUBLIC_SOCKET_ORIGIN` to the HTTPS origin serving the Worker’s WebSocket endpoint.
2. For the Vercel frontend, replace the production Worker hostname in the [Vercel rewrites](vercel.json) and the [sign-in gateway](api/auth-gateway.mjs). Set the same random `AUTH_PROXY_SECRET` as a Worker secret and a Vercel production environment variable. The gateway uses it to authenticate the visitor IP used for rate limiting.
3. Run `npm run deploy` to type-check, build, apply remote D1 migrations, and deploy the Worker with its Durable Object binding. Deploy the same revision of the frontend with `vercel --prod` from your linked Vercel project.

For a single-origin deployment, the Worker can serve both the compiled app and its API. Use that origin for the app and socket settings and run the Worker deploy command in step 3.
