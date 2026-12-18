/** Schema v1（PRAGMA user_version = 1），全部建表语句的单一真源（docs/02 §6.3）。 */
export const SCHEMA_V1: string[] = [
  `CREATE TABLE IF NOT EXISTS settings (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    doc            TEXT    NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1,
    updated_at     INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS plugins (
    id           TEXT PRIMARY KEY,
    kind         TEXT    NOT NULL CHECK (kind IN ('builtin','local')),
    version      TEXT    NOT NULL,
    trusted      INTEGER NOT NULL DEFAULT 0,
    enabled      INTEGER NOT NULL DEFAULT 0,
    install_path TEXT    NOT NULL DEFAULT '',
    installed_at INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS permissions (
    plugin_id  TEXT    NOT NULL,
    capability TEXT    NOT NULL,
    methods    TEXT,
    decision   TEXT    NOT NULL CHECK (decision IN ('granted','denied')),
    decided_at INTEGER NOT NULL,
    PRIMARY KEY (plugin_id, capability)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS usage (
    plugin_id    TEXT PRIMARY KEY,
    favorited    INTEGER NOT NULL DEFAULT 0,
    favorite_seq INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER,
    use_seq      INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_usage_use_seq ON usage(use_seq DESC)`,
  `CREATE TABLE IF NOT EXISTS plugin_kv (
    plugin_id  TEXT    NOT NULL,
    key        TEXT    NOT NULL,
    value      TEXT    NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (plugin_id, key)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS auth_records (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    plugin_id  TEXT    NOT NULL,
    capability TEXT    NOT NULL,
    action     TEXT    NOT NULL CHECK (action IN ('requested','granted','denied','revoked')),
    at         INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auth_records_at ON auth_records(at DESC)`
]

export const EXPECTED_TABLES = [
  'settings',
  'plugins',
  'permissions',
  'usage',
  'plugin_kv',
  'auth_records'
] as const
