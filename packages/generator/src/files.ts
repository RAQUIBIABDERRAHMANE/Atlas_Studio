import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** In-memory representation of a generated workspace: relative path → file content. */
export type WorkspaceFiles = Map<string, string>;

export class WorkspaceWriter {
  readonly files: WorkspaceFiles = new Map();
  constructor(readonly root: string) {}

  write(relPath: string, content: string): void {
    this.files.set(relPath.replace(/\\/g, '/'), content);
  }

  append(relPath: string, content: string): void {
    const key = relPath.replace(/\\/g, '/');
    this.files.set(key, (this.files.get(key) ?? '') + content);
  }

  has(relPath: string): boolean {
    return this.files.has(relPath);
  }

  list(): string[] {
    return [...this.files.keys()].sort();
  }

  /** Write all files to the real filesystem (workspace dir is recreated). */
  flush(): void {
    const root = resolve(this.root);
    if (existsSync(root)) rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    for (const [rel, content] of this.files) {
      const abs = join(root, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf8');
    }
  }
}

/** Escape a string for safe inclusion inside a JS/TS string literal (single quotes). */
export function tsStr(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '')}'`;
}

/** Serialize an object as a pretty TS/JS literal (JSON with double quotes, valid JS). */
export function jsLiteral(value: unknown, indent = 0): string {
  return JSON.stringify(value, null, 2)
    .split('\n')
    .map((line, i) => (i === 0 ? line : ' '.repeat(indent) + line))
    .join('\n');
}

/** Identifier-safe name from a slug: my-site → my_site. */
export function ident(s: string): string {
  return s.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^(\d)/, '_$1');
}
