CREATE TABLE guestbook_messages (
  id TEXT PRIMARY KEY,
  context_key TEXT NOT NULL CHECK (context_key = 'guestbook'),
  nickname TEXT NOT NULL CHECK (length(nickname) BETWEEN 1 AND 30),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','hidden','rejected')),
  visitor_key TEXT NOT NULL,
  submission_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  approved_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(visitor_key, submission_key),
  CHECK (status != 'approved' OR approved_at IS NOT NULL)
);
CREATE INDEX idx_guestbook_public ON guestbook_messages(context_key,status,approved_at DESC,id DESC);
CREATE INDEX idx_guestbook_admin ON guestbook_messages(status,created_at DESC,id DESC);
CREATE TABLE guestbook_owner_replies (
  message_id TEXT PRIMARY KEY REFERENCES guestbook_messages(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  admin_sub TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE guestbook_likes (
  message_id TEXT NOT NULL REFERENCES guestbook_messages(id) ON DELETE CASCADE,
  visitor_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(message_id,visitor_key)
);
CREATE TABLE guestbook_admin_audit (
  id TEXT PRIMARY KEY,
  admin_sub TEXT NOT NULL,
  action TEXT NOT NULL,
  message_id TEXT NOT NULL REFERENCES guestbook_messages(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE guestbook_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_guestbook_rate_expiry ON guestbook_rate_limits(expires_at);
