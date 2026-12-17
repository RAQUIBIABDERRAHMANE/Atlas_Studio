-- OpenBot WebFactory platform schema (control-plane metadata)
-- Portable PostgreSQL 14+ SQL. Applied by packages/db/src/migrate.ts.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'viewer',
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip           TEXT,
  user_agent   TEXT,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  expires_at   TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS websites (
  id                         TEXT PRIMARY KEY,
  name                       TEXT NOT NULL,
  slug                       TEXT NOT NULL UNIQUE,
  type                       TEXT NOT NULL DEFAULT 'other',
  description                TEXT NOT NULL DEFAULT '',
  owner_id                   TEXT NOT NULL REFERENCES users(id),
  status                     TEXT NOT NULL DEFAULT 'draft',
  template_id                TEXT,
  template_version           TEXT,
  current_blueprint_version  INTEGER NOT NULL DEFAULT 0,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS websites_owner_idx ON websites (owner_id);

CREATE TABLE IF NOT EXISTS website_memberships (
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'viewer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (website_id, user_id)
);

CREATE TABLE IF NOT EXISTS blueprint_versions (
  id               TEXT PRIMARY KEY,
  website_id       TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  version          INTEGER NOT NULL,
  blueprint_json   JSONB NOT NULL,
  validation_state TEXT NOT NULL DEFAULT 'pending',
  issues           JSONB NOT NULL DEFAULT '[]'::jsonb,
  note             TEXT NOT NULL DEFAULT '',
  created_by       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (website_id, version)
);

CREATE TABLE IF NOT EXISTS revisions (
  id                 TEXT PRIMARY KEY,
  website_id         TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  blueprint_version  INTEGER NOT NULL,
  revision_number    INTEGER NOT NULL,
  source_ref         TEXT NOT NULL,
  image_ref          TEXT,
  build_state        TEXT NOT NULL DEFAULT 'pending',
  generated_manifest JSONB NOT NULL DEFAULT '{}'::jsonb,
  package_lock       JSONB NOT NULL DEFAULT '[]'::jsonb,
  build_logs         TEXT NOT NULL DEFAULT '',
  error              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (website_id, revision_number)
);

CREATE TABLE IF NOT EXISTS deployments (
  id             TEXT PRIMARY KEY,
  website_id     TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  revision_id    TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
  container_ref  TEXT,
  container_name TEXT,
  image_ref      TEXT,
  port           INTEGER,
  status         TEXT NOT NULL DEFAULT 'pending',
  health_state   TEXT NOT NULL DEFAULT 'unknown',
  is_active      BOOLEAN NOT NULL DEFAULT false,
  error          TEXT,
  logs_excerpt   TEXT NOT NULL DEFAULT '',
  started_at     TIMESTAMPTZ,
  stopped_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deployments_website_idx ON deployments (website_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS deployments_one_active_per_website
  ON deployments (website_id) WHERE is_active = true;

CREATE TABLE IF NOT EXISTS port_reservations (
  port            INTEGER PRIMARY KEY,
  purpose         TEXT NOT NULL DEFAULT 'deployment',
  website_id      TEXT REFERENCES websites(id) ON DELETE CASCADE,
  deployment_id   TEXT REFERENCES deployments(id) ON DELETE SET NULL,
  preview_id      TEXT,
  state           TEXT NOT NULL DEFAULT 'reserved',
  reserved_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at     TIMESTAMPTZ,
  lease_metadata  JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS port_reservations_site_idx ON port_reservations (website_id);

CREATE TABLE IF NOT EXISTS previews (
  id               TEXT PRIMARY KEY,
  website_id       TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  revision_id      TEXT REFERENCES revisions(id) ON DELETE SET NULL,
  operation_id     TEXT,
  container_ref    TEXT,
  container_name   TEXT,
  port             INTEGER,
  url_token_hash   TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'building',
  error            TEXT,
  expires_at       TIMESTAMPTZ NOT NULL,
  started_at       TIMESTAMPTZ,
  stopped_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS previews_website_idx ON previews (website_id, created_at DESC);

CREATE TABLE IF NOT EXISTS domain_routes (
  id                TEXT PRIMARY KEY,
  website_id        TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  deployment_id     TEXT REFERENCES deployments(id) ON DELETE SET NULL,
  hostname          TEXT NOT NULL UNIQUE,
  port              INTEGER NOT NULL,
  tunnel_ref        TEXT,
  dns_record_id     TEXT,
  state             TEXT NOT NULL DEFAULT 'pending_approval',
  approval_required BOOLEAN NOT NULL DEFAULT true,
  approval_ref      TEXT,
  published_at      TIMESTAMPTZ,
  last_error        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS domain_routes_website_idx ON domain_routes (website_id);

CREATE TABLE IF NOT EXISTS database_instances (
  id                TEXT PRIMARY KEY,
  website_id        TEXT NOT NULL UNIQUE REFERENCES websites(id) ON DELETE CASCADE,
  db_name           TEXT NOT NULL UNIQUE,
  role_name         TEXT NOT NULL UNIQUE,
  schema_version    TEXT NOT NULL DEFAULT '0',
  applied_migrations JSONB NOT NULL DEFAULT '[]'::jsonb,
  lifecycle_state   TEXT NOT NULL DEFAULT 'pending',
  last_migration_at TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS operations (
  id                 TEXT PRIMARY KEY,
  kind               TEXT NOT NULL,
  website_id         TEXT REFERENCES websites(id) ON DELETE CASCADE,
  deployment_id      TEXT,
  status             TEXT NOT NULL DEFAULT 'queued',
  stage              TEXT NOT NULL DEFAULT 'queued',
  progress           INTEGER NOT NULL DEFAULT 0,
  message            TEXT NOT NULL DEFAULT '',
  input              JSONB NOT NULL DEFAULT '{}'::jsonb,
  result             JSONB,
  error              JSONB,
  idempotency_key    TEXT,
  approval_required  BOOLEAN NOT NULL DEFAULT false,
  approved_by        TEXT,
  approved_at        TIMESTAMPTZ,
  requested_by       TEXT,
  correlation_id     TEXT NOT NULL DEFAULT '',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at         TIMESTAMPTZ,
  finished_at        TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS operations_idempotency_idx
  ON operations (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS operations_website_idx ON operations (website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS operations_status_idx ON operations (status);

CREATE TABLE IF NOT EXISTS operation_events (
  id           TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  stage        TEXT NOT NULL,
  status       TEXT NOT NULL,
  progress     INTEGER NOT NULL DEFAULT 0,
  message      TEXT NOT NULL DEFAULT '',
  data         JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS operation_events_op_idx ON operation_events (operation_id, created_at);

CREATE TABLE IF NOT EXISTS template_installs (
  id               TEXT PRIMARY KEY,
  template_id      TEXT NOT NULL,
  template_version TEXT NOT NULL,
  website_id       TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  installed_by     TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id             TEXT PRIMARY KEY,
  actor_id       TEXT,
  actor_email    TEXT,
  action         TEXT NOT NULL,
  target_type    TEXT NOT NULL DEFAULT '',
  target_id      TEXT NOT NULL DEFAULT '',
  result         TEXT NOT NULL DEFAULT 'ok',
  correlation_id TEXT NOT NULL DEFAULT '',
  metadata       JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip             TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);
