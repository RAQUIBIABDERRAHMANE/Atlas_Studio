import { newId, AppError, redactString, type OperationStatus, type OperationStage } from '@webfactory/shared';
import type { DbPool } from '@webfactory/db';
import { operationsRepo, auditRepo, type OperationRecord, type OperationEventRecord } from '@webfactory/db';

export interface OperationEventInput {
  stage: OperationStage | string;
  status?: OperationStatus | string;
  progress?: number;
  message?: string;
  data?: unknown;
}

/**
 * Operation tracking (PRD FR-MCP-06 / §4.4): every long-running task is an Operation row with
 * append-only events. Callers get an operation id, poll status, and read real progress.
 */
export function operationsService(pool: DbPool) {
  const repo = operationsRepo(pool);

  async function emit(opId: string, ev: OperationEventInput): Promise<void> {
    await repo.addEvent({
      id: newId('operationEvent'), operationId: opId, stage: ev.stage, status: ev.status ?? 'running',
      progress: Math.max(0, Math.min(100, ev.progress ?? 0)), message: redactString(ev.message ?? ''), data: ev.data,
    });
  }

  return {
    async create(input: { kind: string; websiteId?: string | null; deploymentId?: string | null; input?: Record<string, unknown>; message?: string; requestedBy?: string | null; correlationId?: string; idempotencyKey?: string | null; approvalRequired?: boolean; stage?: string; status?: string }): Promise<OperationRecord> {
      if (input.idempotencyKey) {
        const existing = await repo.findByIdempotencyKey(input.idempotencyKey);
        if (existing) return existing;
      }
      const op = await repo.create({ id: newId('operation'), kind: input.kind, websiteId: input.websiteId ?? null, deploymentId: input.deploymentId ?? null, input: input.input ?? {}, message: input.message ?? '', requestedBy: input.requestedBy ?? null, correlationId: input.correlationId ?? '', idempotencyKey: input.idempotencyKey ?? null, approvalRequired: input.approvalRequired ?? false, stage: input.stage ?? 'queued', status: input.status ?? 'queued' });
      await emit(op.id, { stage: 'queued', status: 'queued', progress: 0, message: input.message ?? 'Queued' });
      return op;
    },

    /** Advance an operation to a new stage: updates the row and appends an event. */
    async advance(opId: string, ev: OperationEventInput & { status?: OperationStatus }): Promise<void> {
      const status = ev.status ?? 'running';
      await repo.update(opId, { status, stage: ev.stage, progress: ev.progress ?? 0, message: redactString(ev.message ?? ''), ...(status === 'running' ? { startedAt: new Date().toISOString() } : {}) });
      await emit(opId, ev);
    },

    async succeed(opId: string, result: unknown, message = 'Completed'): Promise<void> {
      await repo.update(opId, { status: 'succeeded', stage: 'done', progress: 100, message, result, finishedAt: new Date().toISOString() });
      await emit(opId, { stage: 'done', status: 'succeeded', progress: 100, message, data: result });
    },

    async fail(opId: string, error: unknown, stage?: string): Promise<{ code: string; message: string }> {
      const raw = error instanceof Error ? error.message : typeof (error as { message?: unknown })?.message === 'string' ? String((error as { message: string }).message) : String(error);
      const message = redactString(raw).slice(0, 1200);
      const code = (error as { code?: string })?.code ?? 'INTERNAL_ERROR';
      const err = { code, message };
      await repo.update(opId, { status: 'failed', stage: stage ?? 'failed', message, error: err, finishedAt: new Date().toISOString() });
      await emit(opId, { stage: stage ?? 'failed', status: 'failed', message, data: err });
      return err;
    },

    async markAwaitingApproval(opId: string, message: string, data?: unknown): Promise<void> {
      await repo.update(opId, { status: 'awaiting_approval', message });
      await emit(opId, { stage: 'publishing', status: 'awaiting_approval', progress: 80, message, data });
    },

    async approve(opId: string, approvedBy: string): Promise<void> {
      await repo.update(opId, { status: 'running', approvedBy, approvedAt: new Date().toISOString(), message: 'Approved — continuing' });
      await emit(opId, { stage: 'publishing', status: 'running', progress: 85, message: 'Approved by operator' });
    },

    findById: (opId: string) => repo.findById(opId),

    async get(opId: string): Promise<{ operation: OperationRecord; events: OperationEventRecord[] } | null> {
      const operation = await repo.findById(opId);
      if (!operation) return null;
      const events = await repo.listEvents(opId);
      return { operation, events };
    },

    list: (filter: Parameters<typeof repo.list>[0]) => repo.list(filter),
    listRecent: (limit?: number) => repo.listRecent(limit),
    counts: () => repo.counts(),
    findStale: (olderThanSeconds?: number) => repo.findStale(olderThanSeconds),
    findByIdempotencyKey: (key: string) => repo.findByIdempotencyKey(key),

    /** Mark operations abandoned by a previous process as failed so they don't hang forever (recovery on boot). */
    async recoverStale(olderThanSeconds = 300): Promise<number> {
      const stale = await repo.findStale(olderThanSeconds);
      for (const op of stale) {
        await repo.update(op.id, { status: 'failed', stage: 'failed', error: { code: 'INTERRUPTED', message: 'Operation was interrupted by a service restart' }, finishedAt: new Date().toISOString(), message: 'Interrupted by restart' });
        await emit(op.id, { stage: 'failed', status: 'failed', progress: op.progress, message: 'Interrupted by service restart — safe to retry', data: { code: 'INTERRUPTED' } });
      }
      return stale.length;
    },
  };
}
export type OperationsService = ReturnType<typeof operationsService>;

export function auditService(pool: DbPool) {
  const repo = auditRepo(pool);
  return {
    async log(input: { actorId?: string | null; actorEmail?: string | null; action: string; targetType?: string; targetId?: string; result?: string; correlationId?: string; metadata?: Record<string, unknown>; ip?: string }): Promise<void> {
      try {
        await repo.log({ id: newId('audit'), ...input, metadata: input.metadata ?? {} });
      } catch (e) {
        // Audit failures must never break the request, but should be visible in logs.
        console.error('[audit] failed to record event:', (e as Error).message);
      }
    },
    list: (limit?: number) => repo.list(limit),
  };
}
export type AuditService = ReturnType<typeof auditService>;

export function assertNotFailed(r: { ok: boolean; error?: string }, fallback: string): void {
  if (!r.ok) throw new AppError('INTERNAL_ERROR', r.error ?? fallback, 500);
}
