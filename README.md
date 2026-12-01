# InfiniCanvas

[Open InfiniCanvas](https://infinicanvas.click) to create a private workspace with an email address and password. Draw together on an infinite whiteboard or start with a flowchart, mind map, Kanban board, or architecture diagram.

In Account settings you can change your password and generate a single-use recovery code to keep in your password manager. A password reset signs out existing sessions and consumes the code.

## On the canvas

Open **Appearance** on the sign-in page, in your workspace, or in the board toolbar. Choose one of 20 palettes and use **Light**, **Dark**, or **System** to follow your device. Signed-in preferences sync to your account. Changing appearance updates your own view and preserves the colors saved in the drawing.

- Draw with shapes, text, images, freehand strokes, and bound connectors. Use frames, groups, alignment, layers, search, and undo/redo in the Excalidraw editor.
- Insert a Mermaid diagram or reuse symbols from the diagram library. Import and export editable Excalidraw files, or export a picture as PNG or SVG.
- Share a private invitation link with a specific email address. The recipient signs in with that address and accepts the invitation. Owners can grant edit or view access, change roles, and revoke access.
- See collaborators’ cursors and edits as they work. Discuss the board in comment threads, reply, resolve, and reopen them.
- Find boards by name and drawing thumbnail. Duplicate any board you can open to create a private copy of its drawing and images.
- Create named versions and restore an earlier drawing. Restoring first saves a backup of the current drawing. Each board keeps its twelve most recent versions.
- An open editor keeps pending changes in IndexedDB under the signed-in user and board. It retries after a connection interruption and shows the save state in the toolbar.

## Connect an AI agent

Open [Agent connections](https://infinicanvas.click/agents). The remote MCP server runs at `https://infinicanvas.click/mcp` using Streamable HTTP. Add the URL to your MCP client, sign in to InfiniCanvas, and choose read-only or read-and-edit access on the consent screen.

For Codex CLI:

```sh
codex mcp add infinicanvas --url https://infinicanvas.click/mcp
codex mcp login infinicanvas
```

For clients configured with a static bearer token, generate a named personal token on the Agent connections page and set the client’s `Authorization` header to `Bearer <token>`. Personal tokens expire after 90 days. Connections can be revoked from that page at any time. Changing or recovering your password also revokes the account’s agent connections.

Try asking your agent: “Create a board called Release flow. Draw Plan, Review, and Ship, connect them with arrows, and give me the board link.” Agent edits appear in open editors and remain editable by hand.

| Tool | Operation |
| --- | --- |
| `list_boards` | Find accessible boards by name, with pagination. |
| `create_board` | Create a private board and return its URL. |
| `read_board` | Read drawing objects and their revisions in pages. |
| `draw_elements` | Create, update, or delete shapes and text in atomic batches. Use stable object IDs for labels and bound connectors, and reuse the request ID when retrying. |
| `rename_board` | Change the title of a board you can edit. |

The OAuth server supports dynamic client registration, authorization codes with S256 PKCE, and rotating refresh tokens. The effective permissions of every tool call are limited by both the connection scope and the user's current board role.

## Architecture

The production domain serves the React app on Vercel and forwards HTTP API requests to a Cloudflare Worker. The sign-in gateway authenticates the visitor IP it forwards so rate limits apply per visitor. The same Worker can also serve the built app directly.

Cloudflare D1 stores accounts, salted PBKDF2 password hashes, hashed sessions and invitation tokens, board metadata, and permissions. A short-lived, single-use ticket establishes a browser WebSocket directly with the Worker without sending an account cookie across origins.

Each board has a SQLite-backed Durable Object. It serializes accepted element changes, stores image data in chunks, broadcasts updates over hibernatable WebSockets, and keeps board comments and versions. Element versions and nonces resolve concurrent changes deterministically. Removing access or signing out closes affected connections.

The canvas has no fixed page edges. Drag with Space to pan, or open **Navigate** to jump to an object or world coordinate, use the overview map, fit the drawing, or return to the origin. The editor remembers the camera separately for each user and board in that browser.

Clients load boards in bounded WebSocket pages. There is no application-level 16 MiB limit on total board size. Device memory, numeric precision, and the [Cloudflare Durable Objects storage limits](https://developers.cloudflare.com/durable-objects/platform/limits/) still apply. Each embedded image can be up to 2 MiB and each element up to 512 KiB. Deleted elements retain revision information for synchronization. A board supports up to 500 comments and replies. Personal library customization is local to the browser.

## Run locally

Use a current Node.js release (22.12 or newer) and npm.

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

Open `http://localhost:8787`. The dev script builds the app, applies local D1 migrations, and starts Wrangler with a local Durable Object store. Rebuild after frontend edits. For frontend hot reload, keep Wrangler running, set `PUBLIC_APP_ORIGIN=http://localhost:5173` in the local vars, and run `npm run dev:ui` in a second terminal.

## Check and deploy

```sh
npm run typecheck
npm test
npm run build
```

With the local server running, `npx playwright install chromium` and `npm run test:e2e` exercise signup, invitations, synchronized drawing, OAuth agent connections, distant canvas regions, and reopening a board larger than 16 MiB.

The checked-in Wrangler and Vercel configuration targets the published service. For another deployment, create a D1 database, replace its identifier in `wrangler.jsonc`, and change the origins in the Worker, Vercel rewrites, and sign-in gateway. Keep the same random `AUTH_PROXY_SECRET` in Cloudflare Worker secrets and Vercel production environment variables. A single-origin Worker deployment can omit the gateway.

`npm run deploy` applies outstanding remote migrations and deploys the Worker with its Durable Object binding and built assets. Deploy the Vercel project from the same revision with `vercel --prod`. Credentials and local state are excluded from Git.
