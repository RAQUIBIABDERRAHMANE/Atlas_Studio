import type { SchemaManifest } from '@webfactory/shared';

/**
 * Reusable PostgreSQL schema packages.
 * Each package carries entity definitions (for discovery/docs), ordered SQL migrations
 * (applied verbatim to the website's own database and tracked in `_wf_migrations`), and
 * dependency declarations. `destructive: true` migrations require explicit approval.
 */

const auth: SchemaManifest = {
  kind: 'schema',
  name: 'auth',
  version: '1.0.0',
  title: 'Authentication',
  description: 'User accounts, sessions, roles and password credentials for a generated website.',
  dependencies: [],
  entities: [
    {
      name: 'SiteUser',
      table: 'site_users',
      description: 'Registered website user (customer, editor, admin).',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'email', type: 'TEXT', unique: true },
        { name: 'name', type: 'TEXT' },
        { name: 'password_hash', type: 'TEXT' },
        { name: 'role', type: 'TEXT', default: "'member'" },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'updated_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
      indexes: [{ name: 'site_users_email_lower_idx', columns: ['lower(email)'], unique: true }],
    },
    {
      name: 'SiteSession',
      table: 'site_sessions',
      description: 'Server-side sessions (sha256-hashed token).',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'user_id', type: 'TEXT', references: { table: 'site_users', column: 'id', onDelete: 'CASCADE' } },
        { name: 'token_hash', type: 'TEXT', unique: true },
        { name: 'expires_at', type: 'TIMESTAMPTZ' },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'revoked_at', type: 'TIMESTAMPTZ', nullable: true },
      ],
      indexes: [{ name: 'site_sessions_user_idx', columns: ['user_id'] }],
    },
  ],
  migrations: [
    {
      id: 'auth.0001_init',
      description: 'Create site_users and site_sessions',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS site_users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS site_users_email_lower_idx ON site_users (lower(email));

CREATE TABLE IF NOT EXISTS site_sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES site_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS site_sessions_user_idx ON site_sessions (user_id);`,
    },
  ],
  docs: 'Provides `site_users` and `site_sessions`. Site roles: admin, editor, member, viewer. Passwords are scrypt-hashed. Used by the auth backend module.',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const cms: SchemaManifest = {
  kind: 'schema',
  name: 'cms',
  version: '1.0.0',
  title: 'Content management',
  description: 'Pages, posts and categories for editable site content.',
  dependencies: [{ name: 'auth', range: '^1.0.0' }],
  entities: [
    {
      name: 'CmsCategory',
      table: 'cms_categories',
      description: 'Category for grouping posts/pages.',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'name', type: 'TEXT', unique: true },
        { name: 'slug', type: 'TEXT', unique: true },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
    },
    {
      name: 'CmsPost',
      table: 'cms_posts',
      description: 'Article / blog post / editable content entry.',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'title', type: 'TEXT' },
        { name: 'slug', type: 'TEXT', unique: true },
        { name: 'excerpt', type: 'TEXT', default: "''" },
        { name: 'body', type: 'TEXT', default: "''" },
        { name: 'cover_image', type: 'TEXT', default: "''" },
        { name: 'status', type: 'TEXT', default: "'draft'" },
        { name: 'category_id', type: 'TEXT', nullable: true, references: { table: 'cms_categories', column: 'id', onDelete: 'SET NULL' } },
        { name: 'author_id', type: 'TEXT', nullable: true, references: { table: 'site_users', column: 'id', onDelete: 'SET NULL' } },
        { name: 'published_at', type: 'TIMESTAMPTZ', nullable: true },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'updated_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
      indexes: [{ name: 'cms_posts_status_idx', columns: ['status', 'published_at'] }],
    },
  ],
  migrations: [
    {
      id: 'cms.0001_init',
      description: 'Create cms_categories and cms_posts',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS cms_categories (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  slug       TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cms_posts (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  slug         TEXT NOT NULL UNIQUE,
  excerpt      TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',
  cover_image  TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'draft',
  category_id  TEXT REFERENCES cms_categories(id) ON DELETE SET NULL,
  author_id    TEXT REFERENCES site_users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cms_posts_status_idx ON cms_posts (status, published_at);`,
    },
  ],
  docs: 'Adds cms_categories and cms_posts. Posts are draft/published; published_at is set when status becomes published.',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const booking: SchemaManifest = {
  kind: 'schema',
  name: 'booking',
  version: '1.0.0',
  title: 'Reservations & bookings',
  description: 'Reservation requests with date/time, party size, status workflow and optional customer link.',
  dependencies: [{ name: 'auth', range: '^1.0.0' }],
  entities: [
    {
      name: 'Reservation',
      table: 'reservations',
      description: 'A table/room/appointment reservation.',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'customer_name', type: 'TEXT' },
        { name: 'email', type: 'TEXT' },
        { name: 'phone', type: 'TEXT', default: "''" },
        { name: 'date', type: 'DATE' },
        { name: 'time', type: 'TEXT' },
        { name: 'party_size', type: 'INTEGER', default: '2' },
        { name: 'notes', type: 'TEXT', default: "''" },
        { name: 'status', type: 'TEXT', default: "'pending'", enum: ['pending', 'confirmed', 'cancelled', 'completed'] },
        { name: 'user_id', type: 'TEXT', nullable: true, references: { table: 'site_users', column: 'id', onDelete: 'SET NULL' } },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'updated_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
      indexes: [{ name: 'reservations_date_idx', columns: ['date', 'status'] }],
    },
  ],
  migrations: [
    {
      id: 'booking.0001_init',
      description: 'Create reservations table',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS reservations (
  id            TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  email         TEXT NOT NULL,
  phone         TEXT NOT NULL DEFAULT '',
  date          DATE NOT NULL,
  time          TEXT NOT NULL,
  party_size    INTEGER NOT NULL DEFAULT 2 CHECK (party_size > 0 AND party_size <= 100),
  notes         TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','cancelled','completed')),
  user_id       TEXT REFERENCES site_users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reservations_date_idx ON reservations (date, status);`,
    },
  ],
  docs: 'Adds reservations. Status workflow: pending → confirmed → completed, or cancelled. Admin CRUD + public create endpoint.',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const customers: SchemaManifest = {
  kind: 'schema',
  name: 'customers',
  version: '1.0.0',
  title: 'Customers',
  description: 'Customer records linked optionally to a site user account.',
  dependencies: [{ name: 'auth', range: '^1.0.0' }],
  entities: [
    {
      name: 'Customer',
      table: 'customers',
      description: 'Customer / client of the business.',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'name', type: 'TEXT' },
        { name: 'email', type: 'TEXT', unique: true },
        { name: 'phone', type: 'TEXT', default: "''" },
        { name: 'company', type: 'TEXT', default: "''" },
        { name: 'notes', type: 'TEXT', default: "''" },
        { name: 'user_id', type: 'TEXT', nullable: true, references: { table: 'site_users', column: 'id', onDelete: 'SET NULL' } },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'updated_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
    },
  ],
  migrations: [
    {
      id: 'customers.0001_init',
      description: 'Create customers table',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS customers (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  phone      TEXT NOT NULL DEFAULT '',
  company    TEXT NOT NULL DEFAULT '',
  notes      TEXT NOT NULL DEFAULT '',
  user_id    TEXT REFERENCES site_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS customers_email_lower_idx ON customers (lower(email));`,
    },
  ],
  docs: 'Adds customers with unique case-insensitive email.',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const products: SchemaManifest = {
  kind: 'schema',
  name: 'products',
  version: '1.0.0',
  title: 'Products',
  description: 'Product catalog with pricing, stock, categories and featured flag.',
  dependencies: [],
  entities: [
    {
      name: 'ProductCategory',
      table: 'product_categories',
      description: 'Catalog category (also used as menu sections for restaurants).',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'name', type: 'TEXT', unique: true },
        { name: 'slug', type: 'TEXT', unique: true },
        { name: 'description', type: 'TEXT', default: "''" },
        { name: 'sort_order', type: 'INTEGER', default: '0' },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
    },
    {
      name: 'Product',
      table: 'products',
      description: 'Sellable product (or menu dish when used by a restaurant).',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'name', type: 'TEXT' },
        { name: 'slug', type: 'TEXT', unique: true },
        { name: 'description', type: 'TEXT', default: "''" },
        { name: 'price_cents', type: 'INTEGER', default: '0' },
        { name: 'currency', type: 'TEXT', default: "'USD'" },
        { name: 'image_url', type: 'TEXT', default: "''" },
        { name: 'sku', type: 'TEXT', default: "''" },
        { name: 'stock', type: 'INTEGER', default: '0' },
        { name: 'active', type: 'BOOLEAN', default: 'true' },
        { name: 'featured', type: 'BOOLEAN', default: 'false' },
        { name: 'category_id', type: 'TEXT', nullable: true, references: { table: 'product_categories', column: 'id', onDelete: 'SET NULL' } },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'updated_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
      indexes: [{ name: 'products_active_idx', columns: ['active', 'featured'] }],
    },
  ],
  migrations: [
    {
      id: 'products.0001_init',
      description: 'Create product_categories and products',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS product_categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  slug        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS products (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency    TEXT NOT NULL DEFAULT 'USD',
  image_url   TEXT NOT NULL DEFAULT '',
  sku         TEXT NOT NULL DEFAULT '',
  stock       INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT true,
  featured    BOOLEAN NOT NULL DEFAULT false,
  category_id TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS products_active_idx ON products (active, featured);`,
    },
  ],
  docs: 'Adds product_categories and products. Prices stored as integer minor units (price_cents).',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const orders: SchemaManifest = {
  kind: 'schema',
  name: 'orders',
  version: '1.0.0',
  title: 'Orders',
  description: 'Orders with line items, totals and fulfilment status.',
  dependencies: [
    { name: 'customers', range: '^1.0.0' },
    { name: 'products', range: '^1.0.0' },
  ],
  entities: [
    {
      name: 'Order',
      table: 'orders',
      description: 'Customer order header.',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'order_number', type: 'TEXT', unique: true },
        { name: 'customer_id', type: 'TEXT', nullable: true, references: { table: 'customers', column: 'id', onDelete: 'SET NULL' } },
        { name: 'customer_name', type: 'TEXT', default: "''" },
        { name: 'customer_email', type: 'TEXT', default: "''" },
        { name: 'status', type: 'TEXT', default: "'pending'", enum: ['pending', 'paid', 'shipped', 'completed', 'cancelled'] },
        { name: 'total_cents', type: 'INTEGER', default: '0' },
        { name: 'currency', type: 'TEXT', default: "'USD'" },
        { name: 'notes', type: 'TEXT', default: "''" },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'updated_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
      indexes: [{ name: 'orders_status_idx', columns: ['status', 'created_at'] }],
    },
    {
      name: 'OrderItem',
      table: 'order_items',
      description: 'Line items belonging to an order (snapshot of product name/price at purchase time).',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'order_id', type: 'TEXT', references: { table: 'orders', column: 'id', onDelete: 'CASCADE' } },
        { name: 'product_id', type: 'TEXT', nullable: true, references: { table: 'products', column: 'id', onDelete: 'SET NULL' } },
        { name: 'product_name', type: 'TEXT' },
        { name: 'unit_price_cents', type: 'INTEGER' },
        { name: 'quantity', type: 'INTEGER', default: '1' },
        { name: 'line_total_cents', type: 'INTEGER' },
      ],
      indexes: [{ name: 'order_items_order_idx', columns: ['order_id'] }],
    },
  ],
  migrations: [
    {
      id: 'orders.0001_init',
      description: 'Create orders and order_items',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS orders (
  id             TEXT PRIMARY KEY,
  order_number   TEXT NOT NULL UNIQUE,
  customer_id    TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name  TEXT NOT NULL DEFAULT '',
  customer_email TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','shipped','completed','cancelled')),
  total_cents    INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  currency       TEXT NOT NULL DEFAULT 'USD',
  notes          TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status, created_at);
CREATE TABLE IF NOT EXISTS order_items (
  id               TEXT PRIMARY KEY,
  order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id       TEXT REFERENCES products(id) ON DELETE SET NULL,
  product_name     TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  quantity         INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  line_total_cents INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);`,
    },
  ],
  docs: 'Adds orders and order_items. Totals are computed server-side from product prices — never trusted from the client.',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const notifications: SchemaManifest = {
  kind: 'schema',
  name: 'notifications',
  version: '1.0.0',
  title: 'Notifications',
  description: 'Outbox table for notification records (email/in-app) produced by other modules.',
  dependencies: [],
  entities: [
    {
      name: 'Notification',
      table: 'notifications',
      description: 'A notification to be delivered (email or in-app).',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'channel', type: 'TEXT', default: "'email'" },
        { name: 'recipient', type: 'TEXT' },
        { name: 'subject', type: 'TEXT' },
        { name: 'body', type: 'TEXT' },
        { name: 'status', type: 'TEXT', default: "'queued'" },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
        { name: 'sent_at', type: 'TIMESTAMPTZ', nullable: true },
      ],
      indexes: [{ name: 'notifications_status_idx', columns: ['status', 'created_at'] }],
    },
  ],
  migrations: [
    {
      id: 'notifications.0001_init',
      description: 'Create notifications table',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  channel    TEXT NOT NULL DEFAULT 'email',
  recipient  TEXT NOT NULL,
  subject    TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'queued',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS notifications_status_idx ON notifications (status, created_at);`,
    },
  ],
  docs: 'Adds notifications. Delivery is recorded; an SMTP integration can be configured by the operator (never hardcoded).',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

const files: SchemaManifest = {
  kind: 'schema',
  name: 'files',
  version: '1.0.0',
  title: 'File storage metadata',
  description: 'Metadata for uploaded files stored on disk (inside the container volume).',
  dependencies: [{ name: 'auth', range: '^1.0.0' }],
  entities: [
    {
      name: 'StoredFile',
      table: 'files',
      description: 'Uploaded file record.',
      fields: [
        { name: 'id', type: 'TEXT', primaryKey: true },
        { name: 'filename', type: 'TEXT' },
        { name: 'mime_type', type: 'TEXT' },
        { name: 'size_bytes', type: 'INTEGER' },
        { name: 'storage_key', type: 'TEXT', unique: true },
        { name: 'uploaded_by', type: 'TEXT', nullable: true, references: { table: 'site_users', column: 'id', onDelete: 'SET NULL' } },
        { name: 'created_at', type: 'TIMESTAMPTZ', default: 'now()' },
      ],
    },
  ],
  migrations: [
    {
      id: 'files.0001_init',
      description: 'Create files table',
      destructive: false,
      sql: `CREATE TABLE IF NOT EXISTS files (
  id          TEXT PRIMARY KEY,
  filename    TEXT NOT NULL,
  mime_type   TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes  INTEGER NOT NULL DEFAULT 0,
  storage_key TEXT NOT NULL UNIQUE,
  uploaded_by TEXT REFERENCES site_users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);`,
    },
  ],
  docs: 'Adds files metadata table. Files are stored under ./storage inside the site container.',
  compatibility: { platform: '^1.0.0', database: 'postgresql' },
};

export const SCHEMA_PACKAGES: SchemaManifest[] = [auth, cms, booking, customers, products, orders, notifications, files];
export const SCHEMA_BY_NAME = new Map(SCHEMA_PACKAGES.map((s) => [s.name, s]));
