CREATE TABLE wa_commands_new (
  id INTEGER PRIMARY KEY,
  command TEXT NOT NULL CHECK (command IN ('start', 'stop', 'restart', 'catchup', 'backfill', 'refresh-labels')),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'running', 'done', 'error')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO wa_commands_new (id, command, state, created_at, updated_at)
  SELECT id, command, state, created_at, updated_at FROM wa_commands;

DROP TABLE wa_commands;

ALTER TABLE wa_commands_new RENAME TO wa_commands;
