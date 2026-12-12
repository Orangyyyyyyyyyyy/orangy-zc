CREATE TABLE IF NOT EXISTS guestbook_admin_sessions (
  token_hash TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS guestbook_admin_expiry ON guestbook_admin_sessions(expires_at);
