-- A destination is invisible until its drawing and all images have been imported.
CREATE TABLE board_copies (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  request_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('copying','cleaning','complete')),
  UNIQUE(owner_id, request_id)
) STRICT;
CREATE INDEX pending_copies ON board_copies(state, started_at);
