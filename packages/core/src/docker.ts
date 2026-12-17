import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AppError, redactString } from '@webfactory/shared';
import type { PlatformConfig } from '@webfactory/db';

const execFileAsync = promisify(execFile);

export interface DockerRunOptions {
  name: string;
  image: string;
  hostPort: number;
  containerPort: number;
  env: Record<string, string>;
  network?: string;
  memoryMb?: number;
  cpus?: number;
  pidsLimit?: number;
  /** Labels applied to the container (used to find/reconcile WebFactory containers). */
  labels?: Record<string, string>;
  /** Extra volume bindings `{ host, container, readonly }` — only used for local preview mode (never in production deploy). */
  binds?: Array<{ host: string; container: string }>;
}

export interface DockerContainerInfo {
  id: string;
  name: string;
  running: boolean;
  status: string;
  health: string;
  image: string;
  port: number | null;
  exitCode: number | null;
  createdAt: string;
}

export class DockerUnavailableError extends AppError {
  constructor(detail?: string) {
    super('DOCKER_UNAVAILABLE', `Docker is not available on this host${detail ? `: ${detail}` : ''}. Start Docker or set DOCKER_ENABLED=true on a host with a running daemon.`, 503);
  }
}

/**
 * Thin, shell-free Docker CLI wrapper. Every call uses execFile with an argument array
 * (no shell interpolation) so image names, env values and labels cannot inject commands.
 */
export function dockerManager(config: PlatformConfig) {
  const bin = process.env.DOCKER_BIN || 'docker';

  async function run(args: string[], opts: { timeoutMs?: number; input?: string } = {}): Promise<{ stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await execFileAsync(bin, args, {
        timeout: opts.timeoutMs ?? 120_000,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, DOCKER_CLI_HINTS: 'false' },
      });
      return { stdout: stdout.toString(), stderr: stderr.toString() };
    } catch (e) {
      const err = e as { code?: string | number; stdout?: string; stderr?: string; message?: string; killed?: boolean };
      if (err.code === 'ENOENT' || /not recognized|not found/i.test(err.message ?? '')) throw new DockerUnavailableError('docker binary not found');
      if (err.killed) throw new AppError('DOCKER_ERROR', `Docker command timed out: docker ${args[0]}`, 504);
      const stderr = redactString(String(err.stderr ?? '') || String(err.message ?? ''));
      throw new AppError('DOCKER_ERROR', `docker ${args[0]} failed: ${stderr.trim().slice(0, 800)}`, 500);
    }
  }

  async function ensureNetwork(name: string): Promise<void> {
    try {
      await run(['network', 'inspect', name], { timeoutMs: 10_000 });
    } catch {
      await run(['network', 'create', '--label', 'webfactory=1', name], { timeoutMs: 20_000 });
    }
  }

  async function inspect(container: string): Promise<DockerContainerInfo | null> {
    try {
      const { stdout } = await run(['inspect', '--format', '{{json .}}', container], { timeoutMs: 15_000 });
      const j = JSON.parse(stdout.trim()) as {
        Id: string; Name: string; Created: string;
        State: { Running: boolean; Status: string; ExitCode: number; Health?: { Status?: string } };
        Config: { Image: string; Labels?: Record<string, string> };
        NetworkSettings?: { Ports?: Record<string, Array<{ HostPort?: string }> | null> };
      };
      let port: number | null = null;
      for (const binding of Object.values(j.NetworkSettings?.Ports ?? {})) {
        if (binding && binding[0]?.HostPort) { port = Number.parseInt(binding[0].HostPort, 10); break; }
      }
      return {
        id: j.Id, name: j.Name.replace(/^\//, ''), running: j.State.Running, status: j.State.Status,
        health: j.State.Health?.Status ?? 'none', image: j.Config.Image, port,
        exitCode: j.State.ExitCode, createdAt: j.Created,
      };
    } catch {
      return null;
    }
  }

  return {
    async available(): Promise<{ available: boolean; version?: string; detail?: string }> {
      try {
        const { stdout } = await run(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 8000 });
        return { available: true, version: stdout.trim() };
      } catch (e) {
        return { available: false, detail: (e as Error).message };
      }
    },

    ensureNetwork,

    /** Build an image from a workspace directory. Returns the image tag. */
    async build(input: { contextDir: string; tag: string; onLog?: (chunk: string) => void; buildArgs?: Record<string, string> }): Promise<string> {
      const args = ['build', '--pull=false', '-t', input.tag, '--label', 'webfactory=1'];
      for (const [k, v] of Object.entries(input.buildArgs ?? {})) args.push('--build-arg', `${k}=${v}`);
      args.push(input.contextDir);
      await run(args, { timeoutMs: 15 * 60_000 });
      return input.tag;
    },

    /** Build with Compose — compose is the container lifecycle surface, the CLI above is used for the actual calls. Prefer `build`/`run` for single containers. */
    async runContainer(opts: DockerRunOptions): Promise<string> {
      await ensureNetwork(opts.network ?? config.docker.network);
      // Remove any previous container with the same name (idempotent redeploy).
      try { await run(['rm', '-f', opts.name], { timeoutMs: 30_000 }); } catch { /* not running */ }
      const args: string[] = [
        'run', '-d', '--name', opts.name,
        '--label', 'webfactory=1',
        ...Object.entries(opts.labels ?? {}).flatMap(([k, v]) => ['--label', `${k}=${v}`]),
        // Hardening flags (FR-DP-03/04)
        '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges',
        '--pids-limit', String(opts.pidsLimit ?? config.docker.pidsLimit),
        '--memory', `${opts.memoryMb ?? config.docker.memoryMb}m`,
        '--cpus', String(opts.cpus ?? config.docker.cpus),
        '--read-only',
        '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
        '--tmpfs', '/app/.next/cache:rw,noexec,nosuid,size=64m',
        '--tmpfs', '/app/storage:rw,noexec,nosuid,size=64m',
        '--restart', 'unless-stopped',
        '-p', `${config.siteBindAddress}:${opts.hostPort}:${opts.containerPort}`,
        '--health-cmd', `node -e "fetch('http://127.0.0.1:${opts.containerPort}/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`,
        '--health-interval', '15s', '--health-timeout', '5s', '--health-start-period', '25s', '--health-retries', '4',
      ];
      if (opts.network ?? config.docker.network) args.push('--network', opts.network ?? config.docker.network);
      for (const [k, v] of Object.entries(opts.env)) args.push('-e', `${k}=${v}`);
      for (const b of opts.binds ?? []) args.push('-v', `${b.host}:${b.container}`);
      args.push(opts.image);
      const { stdout } = await run(args, { timeoutMs: 60_000 });
      return stdout.trim();
    },

    inspect,

    async logs(container: string, tail = 200): Promise<string> {
      try {
        const { stdout, stderr } = await run(['logs', '--tail', String(tail), container], { timeoutMs: 20_000 });
        return redactString(`${stdout}${stderr}`).slice(-20_000);
      } catch {
        return '';
      }
    },

    async stop(container: string, timeoutSec = 10): Promise<void> {
      try { await run(['stop', '-t', String(timeoutSec), container], { timeoutMs: (timeoutSec + 10) * 1000 }); } catch { /* already stopped */ }
    },
    async start(container: string): Promise<void> { await run(['start', container], { timeoutMs: 30_000 }); },
    async restart(container: string): Promise<void> { await run(['restart', container], { timeoutMs: 60_000 }); },
    async remove(container: string): Promise<boolean> {
      try { await run(['rm', '-f', container], { timeoutMs: 30_000 }); return true; } catch (e) {
        if (e instanceof AppError && /No such container/i.test(e.message)) return true;
        throw e;
      }
    },
    async removeImage(tag: string): Promise<void> {
      try { await run(['rmi', '-f', tag], { timeoutMs: 60_000 }); } catch { /* in use by a container or already gone */ }
    },
    async listByLabel(label: string): Promise<DockerContainerInfo[]> {
      try {
        const { stdout } = await run(['ps', '-a', '--filter', `label=${label}`, '--format', '{{.Names}}'], { timeoutMs: 15_000 });
        const names = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const out: DockerContainerInfo[] = [];
        for (const n of names) { const info = await inspect(n); if (info) out.push(info); }
        return out;
      } catch {
        return [];
      }
    },
  };
}
export type DockerManager = ReturnType<typeof dockerManager>;
