CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE boards (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  template TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleting INTEGER NOT NULL DEFAULT 0 CHECK(deleting IN (0, 1))
) STRICT;
CREATE INDEX boards_by_owner ON boards(owner_id, updated_at DESC);

CREATE TABLE board_members (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
  PRIMARY KEY (board_id, user_id)
) STRICT;
CREATE INDEX memberships_by_user ON board_members(user_id, board_id);

CREATE TABLE board_invites (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (board_id, email)
) STRICT;
CREATE INDEX invites_expiry ON board_invites(expires_at);

CREATE TABLE session_rooms (
  token_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  PRIMARY KEY (token_hash, board_id)
) STRICT;
CREATE INDEX sessions_by_board ON session_rooms(board_id);

CREATE TABLE socket_tickets (
  ticket_hash TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX tickets_expiry ON socket_tickets(expires_at);
CREATE INDEX tickets_session ON socket_tickets(session_hash);
CREATE INDEX tickets_board ON socket_tickets(board_id);

CREATE TABLE auth_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX limits_expiry ON auth_limits(expires_at);
