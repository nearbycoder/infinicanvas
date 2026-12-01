CREATE TABLE account_appearance (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  palette TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('light', 'dark', 'system'))
) STRICT;
