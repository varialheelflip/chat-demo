CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  root_message_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_updated_at ON sessions(updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  session_id TEXT NOT NULL,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  parent_id TEXT,
  selected_child_id TEXT,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);

CREATE INDEX IF NOT EXISTS idx_messages_session_seq ON messages(session_id, seq);

-- object_key 预留给后续 R2 附件存储，第一版固定为 NULL。
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  object_key TEXT,
  server_id TEXT,
  image_size_checked INTEGER,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  is_image INTEGER NOT NULL,
  mime_type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_attachments (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  attachment_id TEXT NOT NULL,
  PRIMARY KEY (session_id, message_id, position)
);

CREATE INDEX IF NOT EXISTS idx_message_attachments_attachment ON message_attachments(attachment_id);
CREATE INDEX IF NOT EXISTS idx_message_attachments_session ON message_attachments(session_id);
