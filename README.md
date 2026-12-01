# InfiniCanvas

[Open InfiniCanvas](https://infinicanvas.click) to create a private workspace with an email address and password. Draw together on an infinite whiteboard or start with a flowchart, mind map, Kanban board, or architecture diagram.

In Account settings you can change your password and generate a single-use recovery code to keep in your password manager. A password reset signs out existing sessions and consumes the code.

## On the canvas

- Draw with shapes, text, images, freehand strokes, and bound connectors. Use frames, groups, alignment, layers, search, and undo/redo in the Excalidraw editor.
- Insert a Mermaid diagram or reuse symbols from the diagram library. Import and export editable Excalidraw files, or export a picture as PNG or SVG.
- Share a private invitation link with a specific email address. The recipient signs in with that address and accepts the invitation. Owners can grant edit or view access, change roles, and revoke access.
- See collaborators’ cursors and edits as they work. Discuss the board in comment threads, reply, resolve, and reopen them.
- Find boards by name and drawing thumbnail. Duplicate any board you can open to create a private copy of its drawing and images.
- Create named versions and restore an earlier drawing. Restoring first saves a backup of the current drawing. Each board keeps its twelve most recent versions.
- An open editor keeps pending changes in IndexedDB under the signed-in user and board. It retries after a connection interruption and shows the save state in the toolbar.

## Architecture

The production domain serves the React app on Vercel and forwards HTTP API requests to a Cloudflare Worker. The sign-in gateway authenticates the visitor IP it forwards so rate limits apply per visitor. The same Worker can also serve the built app directly.

Cloudflare D1 stores accounts, salted PBKDF2 password hashes, hashed sessions and invitation tokens, board metadata, and permissions. A short-lived, single-use ticket establishes a browser WebSocket directly with the Worker without sending an account cookie across origins.

Each board has a SQLite-backed Durable Object. It serializes accepted element changes, stores image data in chunks, broadcasts updates over hibernatable WebSockets, and keeps board comments and versions. Element versions and nonces resolve concurrent changes deterministically. Removing access or signing out closes affected connections.

The coordinate space allows panning in any direction. Storage limits per board are 16 MiB for the serialized drawing and images, 2 MiB per embedded image, and 512 KiB per element. Deleted elements retain revision information for synchronization. A board supports up to 500 comments and replies. Personal library customization is local to the browser.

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

With the local server running, `npx playwright install chromium` and `npm run test:e2e` exercise signup, invitations, synchronized drawing, comments, restore, and reload in two browser sessions.

The checked-in Wrangler and Vercel configuration targets the published service. For another deployment, create a D1 database, replace its identifier in `wrangler.jsonc`, and change the origins in the Worker, Vercel rewrites, and sign-in gateway. Keep the same random `AUTH_PROXY_SECRET` in Cloudflare Worker secrets and Vercel production environment variables. A single-origin Worker deployment can omit the gateway.

`npm run deploy` applies outstanding remote migrations and deploys the Worker with its Durable Object binding and built assets. Deploy the Vercel project from the same revision with `vercel --prod`. Credentials and local state are excluded from Git.
