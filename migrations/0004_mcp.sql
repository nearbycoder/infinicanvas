CREATE TABLE mcp_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  auth_method TEXT NOT NULL,
  scopes TEXT NOT NULL,
  allow_refresh INTEGER NOT NULL CHECK (allow_refresh IN (0, 1)),
  secret_hash TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE mcp_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT REFERENCES mcp_clients(id),
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  resource TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  access_hash TEXT UNIQUE,
  access_until INTEGER,
  refresh_hash TEXT UNIQUE,
  code_hash TEXT UNIQUE,
  code_until INTEGER,
  redirect_uri TEXT,
  challenge TEXT
) STRICT;
CREATE INDEX mcp_connections_user ON mcp_connections(user_id);
CREATE INDEX mcp_connections_client ON mcp_connections(client_id);
CREATE INDEX mcp_connections_expiry ON mcp_connections(expires_at);
CREATE TABLE mcp_used_refresh (
  hash TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES mcp_connections(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX mcp_used_refresh_connection ON mcp_used_refresh(connection_id);
