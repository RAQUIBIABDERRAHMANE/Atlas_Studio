/**
 * Runtime source files for backend modules, copied into the generated site's `server/modules/`.
 * Each file is a real Fastify plugin: `export function register(app: FastifyInstance): void`.
 */
export const MODULE_SOURCES: Record<string, string> = {
  'auth.ts': `import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { runtimeConfig } from '../config.js';
import {
  newId, hashPassword, verifyPassword, createSession, clearSession, getSessionUser,
  requireUser, publicUser, EMAIL_RE,
} from '../auth.js';

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).regex(EMAIL_RE, 'Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  name: z.string().trim().max(80).optional().default(''),
});
const loginSchema = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().min(1).max(200) });
const changeSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(200) });

function fieldsFrom(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'form';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export function register(app: FastifyInstance): void {
  app.post('/api/auth/register', async (req, reply) => {
    if (!runtimeConfig.selfRegistration) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Registration is disabled' } });
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Please check the form', details: { fields: fieldsFrom(parsed.error) } } });
    const { email, password, name } = parsed.data;
    const existing = await query('SELECT id FROM site_users WHERE lower(email) = lower($1)', [email]);
    if (existing.rows.length > 0) return reply.code(409).send({ error: { code: 'CONFLICT', message: 'An account with this email already exists' } });
    const countRes = await query('SELECT count(*)::int AS c FROM site_users');
    const isFirst = countRes.rows[0].c === 0;
    const role = isFirst && runtimeConfig.firstUserIsAdmin ? 'admin' : 'member';
    const id = newId('usr');
    const passwordHash = await hashPassword(password);
    const r = await query('INSERT INTO site_users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, email, name, role, created_at', [id, email, name, passwordHash, role]);
    await createSession(r.rows[0].id, reply);
    return reply.code(201).send({ user: publicUser(r.rows[0]) });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Email and password are required' } });
    const { email, password } = parsed.data;
    const r = await query('SELECT * FROM site_users WHERE lower(email) = lower($1)', [email]);
    const row = r.rows[0];
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' } });
    }
    await createSession(row.id, reply);
    return { user: publicUser(row) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await clearSession(req, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const user = await getSessionUser(req);
    return { user: user ? publicUser(user) : null };
  });

  app.post('/api/auth/change-password', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = changeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'New password must be at least 8 characters', details: { fields: fieldsFrom(parsed.error) } } });
    const r = await query('SELECT password_hash FROM site_users WHERE id = $1', [user.id]);
    if (!r.rows[0] || !(await verifyPassword(parsed.data.currentPassword, r.rows[0].password_hash))) {
      return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Current password is incorrect' } });
    }
    const hash = await hashPassword(parsed.data.newPassword);
    await query('UPDATE site_users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, hash]);
    return { ok: true };
  });
}
`,
  'booking.ts': `import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { newId, getSessionUser, requireUser } from '../auth.js';

const createSchema = z.object({
  customer_name: z.string().trim().min(1, 'Name is required').max(120),
  email: z.string().trim().toLowerCase().max(254).regex(/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/, 'Enter a valid email address'),
  phone: z.string().trim().max(40).optional().default(''),
  date: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/, 'Choose a date'),
  time: z.string().trim().regex(/^([01]\\d|2[0-3]):[0-5]\\d$/, 'Choose a time'),
  party_size: z.coerce.number().int().min(1, 'Party size must be at least 1').max(100),
  notes: z.string().trim().max(1000).optional().default(''),
});

function fieldsFrom(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) { const k = issue.path.join('.') || 'form'; if (!out[k]) out[k] = issue.message; }
  return out;
}

export function register(app: FastifyInstance): void {
  app.post('/api/reservations', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Please check the reservation form', details: { fields: fieldsFrom(parsed.error) } } });
    }
    const d = parsed.data;
    const today = new Date().toISOString().slice(0, 10);
    if (d.date < today) {
      return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Please choose a date in the future', details: { fields: { date: 'Date cannot be in the past' } } } });
    }
    const user = await getSessionUser(req);
    const id = newId('rsv');
    const r = await query(
      \`INSERT INTO reservations (id, customer_name, email, phone, date, time, party_size, notes, status, user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) RETURNING id, customer_name, email, phone, date, time, party_size, notes, status, created_at\`,
      [id, d.customer_name, d.email, d.phone, d.date, d.time, d.party_size, d.notes, user ? user.id : null],
    );
    return reply.code(201).send({ reservation: r.rows[0] });
  });

  app.get('/api/reservations/mine', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const r = await query('SELECT id, date, time, party_size, status, notes, created_at FROM reservations WHERE user_id = $1 ORDER BY date DESC, time DESC', [user.id]);
    return { reservations: r.rows };
  });
}
`,
  'products.ts': `import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';

function toProduct(row: Record<string, unknown>) {
  return {
    id: row.id, name: row.name, slug: row.slug, description: row.description,
    price_cents: Number(row.price_cents), currency: row.currency, image_url: row.image_url,
    sku: row.sku, stock: Number(row.stock), active: row.active, featured: row.featured,
    category_id: row.category_id,
  };
}

export function register(app: FastifyInstance): void {
  app.get('/api/products', async (req) => {
    const q = req.query as { featured?: string; limit?: string };
    const limit = Math.min(Math.max(Number.parseInt(q.limit ?? '24', 10) || 24, 1), 100);
    const featured = q.featured === 'true' || q.featured === '1';
    const r = await query(
      \`SELECT * FROM products WHERE active = true \${featured ? 'AND featured = true' : ''} ORDER BY featured DESC, name ASC LIMIT $1\`,
      [limit],
    );
    return { items: r.rows.map(toProduct) };
  });

  app.get('/api/products/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const r = await query('SELECT * FROM products WHERE id = $1 AND active = true', [id]);
    if (!r.rows[0]) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Product not found' } });
    return { product: toProduct(r.rows[0]) };
  });

  app.get('/api/menu', async () => {
    const cats = await query('SELECT id, name, description FROM product_categories ORDER BY sort_order ASC, name ASC');
    const prods = await query('SELECT * FROM products WHERE active = true ORDER BY name ASC');
    const byCat = new Map<string, Array<ReturnType<typeof toProduct>>>();
    for (const row of prods.rows) {
      const p = toProduct(row);
      const key = (p.category_id as string | null) ?? '__uncategorized__';
      if (!byCat.has(key)) byCat.set(key, []);
      byCat.get(key)!.push(p);
    }
    interface MenuCategory { id: string; name: string; description: string | null; products: Array<ReturnType<typeof toProduct>> }
    const categories: MenuCategory[] = cats.rows
      .map((c): MenuCategory => ({ id: c.id as string, name: c.name as string, description: (c.description as string) ?? null, products: byCat.get(c.id as string) ?? [] }))
      .filter((c) => c.products.length > 0);
    const uncategorized = byCat.get('__uncategorized__') ?? [];
    if (uncategorized.length > 0) categories.push({ id: 'uncategorized', name: 'More', description: null, products: uncategorized });
    return { categories };
  });
}
`,
  'cms.ts': `import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';

export function register(app: FastifyInstance): void {
  app.get('/api/posts', async (req) => {
    const q = req.query as { limit?: string };
    const limit = Math.min(Math.max(Number.parseInt(q.limit ?? '20', 10) || 20, 1), 50);
    const r = await query(
      \`SELECT p.id, p.title, p.slug, p.excerpt, p.cover_image, p.published_at, c.name AS category
       FROM cms_posts p LEFT JOIN cms_categories c ON c.id = p.category_id
       WHERE p.status = 'published' ORDER BY p.published_at DESC NULLS LAST, p.created_at DESC LIMIT $1\`,
      [limit],
    );
    return { posts: r.rows };
  });

  app.get('/api/posts/:slug', async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const r = await query("SELECT id, title, slug, excerpt, body, cover_image, published_at FROM cms_posts WHERE slug = $1 AND status = 'published'", [slug]);
    if (!r.rows[0]) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Post not found' } });
    return { post: r.rows[0] };
  });
}
`,
  'notifications.ts': `import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { newId } from '../auth.js';
import { runtimeConfig } from '../config.js';

const contactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: z.string().trim().toLowerCase().max(254).regex(/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/, 'Enter a valid email address'),
  subject: z.string().trim().max(160).optional().default('Contact form message'),
  message: z.string().trim().min(1, 'Message is required').max(4000),
});

function fieldsFrom(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) { const k = issue.path.join('.') || 'form'; if (!out[k]) out[k] = issue.message; }
  return out;
}

export function register(app: FastifyInstance): void {
  app.post('/api/contact', async (req, reply) => {
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Please check the form', details: { fields: fieldsFrom(parsed.error) } } });
    const d = parsed.data;
    const recipient = runtimeConfig.contactEmail || 'site-owner@localhost';
    const body = \`From: \${d.name} <\${d.email}>\\n\\n\${d.message}\`;
    await query('INSERT INTO notifications (id, channel, recipient, subject, body, status) VALUES ($1, $2, $3, $4, $5, $6)', [newId('ntf'), 'contact', recipient, d.subject || 'Contact form message', body, 'queued']);
    return reply.code(201).send({ ok: true });
  });
}
`,
};
