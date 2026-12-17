/**
 * Roles, permissions and the role→permission matrix.
 * Enforced server-side on every API route and every MCP tool.
 */

export const ROLES = [
  'platform_owner',
  'platform_admin',
  'developer',
  'website_owner',
  'website_admin',
  'viewer',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  platform_owner: 'Platform Owner',
  platform_admin: 'Platform Admin',
  developer: 'Developer',
  website_owner: 'Website Owner',
  website_admin: 'Website Admin',
  viewer: 'Viewer',
};

export const PERMISSIONS = [
  // Platform-level
  'platform.manage', // settings, ports config, users/roles
  'platform.view_audit',
  'users.manage',
  'ports.manage',
  'routes.manage',
  'templates.manage',
  // Website-scoped
  'website.view',
  'website.create',
  'website.update',
  'website.generate',
  'website.preview',
  'website.build',
  'website.deploy',
  'website.publish',
  'website.stop',
  'website.restart',
  'website.rollback',
  'website.delete',
  'website.logs',
  'website.members.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Platform-scope permissions (not tied to a single website). */
export const PLATFORM_PERMISSIONS: Permission[] = [
  'platform.manage',
  'platform.view_audit',
  'users.manage',
  'ports.manage',
  'routes.manage',
  'templates.manage',
];

export const WEBSITE_PERMISSIONS: Permission[] = [
  'website.view',
  'website.create',
  'website.update',
  'website.generate',
  'website.preview',
  'website.build',
  'website.deploy',
  'website.publish',
  'website.stop',
  'website.restart',
  'website.rollback',
  'website.delete',
  'website.logs',
  'website.members.manage',
];

/** Website-scoped role names (stored in Membership.role). */
export const WEBSITE_ROLES = ['website_owner', 'website_admin', 'viewer', 'developer'] as const;

const ALL_WEBSITE_PERMS = [...WEBSITE_PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  platform_owner: [...PERMISSIONS],
  platform_admin: [...PERMISSIONS],
  developer: [
    'website.view',
    'website.create',
    'website.update',
    'website.generate',
    'website.preview',
    'website.build',
    'website.deploy',
    'website.stop',
    'website.restart',
    'website.rollback',
    'website.logs',
  ],
  website_owner: [
    'website.view',
    'website.update',
    'website.generate',
    'website.preview',
    'website.build',
    'website.deploy',
    'website.publish',
    'website.stop',
    'website.restart',
    'website.rollback',
    'website.delete',
    'website.logs',
    'website.members.manage',
  ],
  website_admin: [
    'website.view',
    'website.update',
    'website.generate',
    'website.preview',
    'website.build',
    'website.deploy',
    'website.stop',
    'website.restart',
    'website.logs',
  ],
  viewer: ['website.view', 'website.logs'],
};

export function permissionsForRole(role: Role): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[role] ?? []).includes(permission);
}

export function isPlatformRole(role: Role): boolean {
  return role === 'platform_owner' || role === 'platform_admin' || role === 'developer';
}

/** Can `role` act at all on websites without membership? */
export function hasImplicitWebsiteAccess(role: Role): boolean {
  return role === 'platform_owner' || role === 'platform_admin' || role === 'developer';
}

/** Generated-website roles: the default model reused by the auth module. */
export const SITE_ROLES = ['admin', 'editor', 'member', 'viewer'] as const;
export type SiteRole = (typeof SITE_ROLES)[number];

export const SITE_ROLE_PERMISSIONS: Record<SiteRole, string[]> = {
  admin: ['admin.access', 'content.read', 'content.write', 'content.delete', 'users.manage', 'settings.manage'],
  editor: ['admin.access', 'content.read', 'content.write', 'content.delete'],
  member: ['content.read', 'content.write'],
  viewer: ['content.read'],
};

export const ALL_WEBSITE_PERMISSIONS = ALL_WEBSITE_PERMS;
