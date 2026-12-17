/**
 * Website lifecycle, deployment, operation and route states (PRD §4.3, §6.1).
 */

export const WEBSITE_STATUSES = [
  'draft',
  'blueprint_validated',
  'generating',
  'preview_building',
  'preview_ready',
  'build_validated',
  'deploying',
  'healthy',
  'published',
  'stopped',
  'failed',
  'archived',
  'deleted',
] as const;
export type WebsiteStatus = (typeof WEBSITE_STATUSES)[number];

export const DEPLOYMENT_STATUSES = [
  'pending',
  'building',
  'starting',
  'healthy',
  'unhealthy',
  'stopped',
  'failed',
  'deleted',
] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

export const HEALTH_STATES = ['unknown', 'healthy', 'unhealthy'] as const;
export type HealthState = (typeof HEALTH_STATES)[number];

export const OPERATION_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'awaiting_approval'] as const;
export type OperationStatus = (typeof OPERATION_STATUSES)[number];

/** Real pipeline stages — each one corresponds to work actually performed. */
export const OPERATION_STAGES = [
  'queued',
  'blueprint_created',
  'components_resolved',
  'modules_resolved',
  'database_resolved',
  'frontend_generated',
  'backend_generated',
  'migrations_generated',
  'admin_generated',
  'building',
  'starting_preview',
  'health_check',
  'preview_ready',
  'deploying',
  'starting',
  'publishing',
  'published',
  'unpublishing',
  'done',
  'failed',
] as const;
export type OperationStage = (typeof OPERATION_STAGES)[number];

export const OPERATION_KINDS = [
  'website.create',
  'website.generate',
  'website.preview.start',
  'website.preview.stop',
  'website.build',
  'website.deploy',
  'website.publish',
  'website.unpublish',
  'website.stop',
  'website.restart',
  'website.rollback',
  'website.delete',
  'website.destroy',
  'website.preview.cleanup',
  'website.build.validate',
  'website.logs',
  'website.status',
  'website.admin.generate',
] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];

export const ROUTE_STATES = [
  'pending_approval',
  'approved',
  'provisioning',
  'active',
  'failed',
  'unpublishing',
  'inactive',
] as const;
export type RouteState = (typeof ROUTE_STATES)[number];

export const PORT_STATES = ['reserved', 'active', 'releasing'] as const;
export type PortState = (typeof PORT_STATES)[number];

export const PORT_PURPOSES = ['deployment', 'preview', 'reserved-config'] as const;
export type PortPurpose = (typeof PORT_PURPOSES)[number];

export const PREVIEW_STATUSES = ['building', 'starting', 'ready', 'failed', 'stopped', 'expired'] as const;
export type PreviewStatus = (typeof PREVIEW_STATUSES)[number];

export const REVISION_BUILD_STATES = ['pending', 'generated', 'built', 'validated', 'failed'] as const;
export type RevisionBuildState = (typeof REVISION_BUILD_STATES)[number];

export const DATABASE_LIFECYCLE_STATES = ['pending', 'provisioning', 'ready', 'migrated', 'failed', 'deleted'] as const;
export type DatabaseLifecycleState = (typeof DATABASE_LIFECYCLE_STATES)[number];
