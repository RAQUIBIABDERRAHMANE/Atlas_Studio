/**
 * Real TSX source for every registry component.
 * The generator writes these files into `<workspace>/components/registry/` and
 * rewrites `@/components/ui/*` imports to the site's shadcn-style primitives.
 *
 * Conventions:
 *  - Tailwind utility classes only; design tokens are CSS variables (`--wf-*`) applied
 *    by the site's globals.css so one component set serves every blueprint's design system.
 *  - No Next.js-specific imports inside shared components (so they can be used from client
 *    or server components); components needing data do their own fetch in `useEffect`.
 */
export const COMPONENT_SOURCES: Record<string, string> = {
  'button.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  href?: string;
  loading?: boolean;
}

const base = 'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50';
const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-[var(--wf-primary)] text-[var(--wf-primary-foreground)] hover:opacity-90',
  secondary: 'bg-[var(--wf-secondary)] text-[var(--wf-secondary-foreground)] hover:opacity-90',
  outline: 'border border-[var(--wf-border)] bg-transparent text-[var(--wf-foreground)] hover:bg-[var(--wf-muted)]',
  ghost: 'bg-transparent text-[var(--wf-foreground)] hover:bg-[var(--wf-muted)]',
  danger: 'bg-[var(--wf-destructive)] text-white hover:opacity-90',
};
const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'h-9 px-3 text-sm',
  md: 'h-11 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
};

export function Button({ variant = 'primary', size = 'md', href, loading = false, className = '', children, disabled, ...rest }: ButtonProps) {
  const cls = \`\${base} \${variants[variant]} \${sizes[size]} \${className}\`;
  const content = (
    <>
      {loading ? <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
      {children}
    </>
  );
  if (href) {
    return (
      <a href={withBase(href)} className={cls} aria-disabled={disabled || loading || undefined}>
        {content}
      </a>
    );
  }
  return (
    <button type={rest.type ?? 'button'} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {content}
    </button>
  );
}
`,
  'badge.tsx': `import * as React from 'react';

export interface BadgeProps {
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'outline';
  children: React.ReactNode;
}

const tones: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-[var(--wf-muted)] text-[var(--wf-muted-foreground)]',
  success: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
  warning: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  danger: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100',
  outline: 'border border-[var(--wf-border)] text-[var(--wf-foreground)]',
};

export function Badge({ variant = 'default', children }: BadgeProps) {
  return <span className={\`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium \${tones[variant]}\`}>{children}</span>;
}
`,
  'container.tsx': `import * as React from 'react';

export interface ContainerProps {
  className?: string;
  narrow?: boolean;
  children: React.ReactNode;
}

export function Container({ className = '', narrow = false, children }: ContainerProps) {
  return (
    <div className={\`mx-auto w-full px-4 sm:px-6 lg:px-8 \${narrow ? 'max-w-3xl' : ''}\${className}\`} style={narrow ? undefined : { maxWidth: 'var(--wf-max-width, 72rem)' }}>
      {children}
    </div>
  );
}
`,
  'section.tsx': `import * as React from 'react';

export interface SectionProps {
  id?: string;
  tone?: 'default' | 'muted' | 'accent';
  className?: string;
  children: React.ReactNode;
}

const tones: Record<NonNullable<SectionProps['tone']>, string> = {
  default: '',
  muted: 'bg-[var(--wf-muted)]',
  accent: 'bg-[var(--wf-accent)] text-[var(--wf-accent-foreground)]',
};

export function Section({ id, tone = 'default', className = '', children }: SectionProps) {
  return (
    <section id={id} className={\`py-16 md:py-24 \${tones[tone]} \${className}\`}>
      {children}
    </section>
  );
}
`,
  'stack.tsx': `import * as React from 'react';

export interface StackProps {
  direction?: 'vertical' | 'horizontal';
  gap?: 'xs' | 'sm' | 'md' | 'lg';
  align?: 'start' | 'center' | 'end' | 'stretch';
  className?: string;
  children: React.ReactNode;
}

const gaps = { xs: 'gap-1', sm: 'gap-2', md: 'gap-4', lg: 'gap-8' } as const;
const aligns = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' } as const;

export function Stack({ direction = 'vertical', gap = 'md', align = 'stretch', className = '', children }: StackProps) {
  return <div className={\`flex \${direction === 'vertical' ? 'flex-col' : 'flex-row flex-wrap'} \${gaps[gap]} \${aligns[align]} \${className}\`}>{children}</div>;
}
`,
  'flex.tsx': `import * as React from 'react';

export interface FlexProps {
  justify?: 'start' | 'center' | 'between' | 'end';
  align?: 'start' | 'center' | 'end';
  wrap?: boolean;
  className?: string;
  children: React.ReactNode;
}

const justifyMap = { start: 'justify-start', center: 'justify-center', between: 'justify-between', end: 'justify-end' } as const;
const alignMap = { start: 'items-start', center: 'items-center', end: 'items-end' } as const;

export function Flex({ justify = 'start', align = 'center', wrap = true, className = '', children }: FlexProps) {
  return <div className={\`flex \${justifyMap[justify]} \${alignMap[align]} \${wrap ? 'flex-wrap' : ''} \${className}\`}>{children}</div>;
}
`,
  'grid.tsx': `import * as React from 'react';

export interface GridProps {
  cols?: '1' | '2' | '3' | '4';
  gap?: 'sm' | 'md' | 'lg';
  className?: string;
  children: React.ReactNode;
}

const colMap = { '1': 'grid-cols-1', '2': 'grid-cols-1 sm:grid-cols-2', '3': 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3', '4': 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4' } as const;
const gapMap = { sm: 'gap-3', md: 'gap-6', lg: 'gap-8' } as const;

export function Grid({ cols = '3', gap = 'md', className = '', children }: GridProps) {
  return <div className={\`grid \${colMap[cols]} \${gapMap[gap]} \${className}\`}>{children}</div>;
}
`,
  'typography.tsx': `import * as React from 'react';

export interface TypographyProps {
  as?: 'h1' | 'h2' | 'h3' | 'h4' | 'p' | 'span' | 'blockquote' | 'small';
  variant?: 'display' | 'h1' | 'h2' | 'h3' | 'h4' | 'lead' | 'body' | 'small' | 'muted' | 'quote';
  className?: string;
  children: React.ReactNode;
}

const styles: Record<NonNullable<TypographyProps['variant']>, string> = {
  display: 'text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.05]',
  h1: 'text-3xl sm:text-4xl font-bold tracking-tight leading-tight',
  h2: 'text-2xl sm:text-3xl font-semibold tracking-tight leading-tight',
  h3: 'text-xl font-semibold leading-snug',
  h4: 'text-lg font-semibold',
  lead: 'text-lg sm:text-xl text-[var(--wf-muted-foreground)] leading-relaxed',
  body: 'text-base leading-relaxed',
  small: 'text-sm',
  muted: 'text-sm text-[var(--wf-muted-foreground)]',
  quote: 'text-lg leading-relaxed italic',
};

export function Typography({ as: Tag = 'p', variant = 'body', className = '', children }: TypographyProps) {
  return <Tag className={\`\${styles[variant]} \${className}\`}>{children}</Tag>;
}
`,
  'card.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';

export interface CardProps {
  title?: string;
  description?: string;
  href?: string;
  className?: string;
  children?: React.ReactNode;
}

export function Card({ title, description, href, className = '', children }: CardProps) {
  return (
    <div className={\`rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6 text-[var(--wf-card-foreground)] \${href ? 'transition-shadow duration-150 hover:shadow-md' : ''} \${className}\`}>
      {title ? (
        <h3 className="text-lg font-semibold leading-snug">
          {href ? (
            <a href={withBase(href)} className="underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]">
              {title}
            </a>
          ) : (
            title
          )}
        </h3>
      ) : null}
      {description ? <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">{description}</p> : null}
      {children ? <div className={title || description ? 'mt-4' : ''}>{children}</div> : null}
    </div>
  );
}
`,
  'avatar.tsx': `import * as React from 'react';

export interface AvatarProps {
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
}

const sizes = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-12 w-12 text-base' } as const;

export function Avatar({ name, src, size = 'md' }: AvatarProps) {
  const initials = name.split(/\\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className={\`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--wf-muted)] font-medium text-[var(--wf-muted-foreground)] \${sizes[size]}\`}>
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span aria-hidden="true">{initials}</span>}
    </span>
  );
}
`,
  'input.tsx': `import * as React from 'react';

export interface InputProps {
  label: string;
  name: string;
  type?: 'text' | 'email' | 'tel' | 'password' | 'number' | 'date' | 'time' | 'url';
  placeholder?: string;
  required?: boolean;
  error?: string;
  hint?: string;
  defaultValue?: string;
  min?: number;
  max?: number;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export function Input({ label, name, type = 'text', placeholder, required, error, hint, defaultValue, min, max, value, onChange }: InputProps) {
  const id = \`field-\${name}\`;
  const describedBy = [error ? \`\${id}-error\` : null, hint ? \`\${id}-hint\` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}{required ? <span aria-hidden="true" className="ml-0.5 text-[var(--wf-destructive)]">*</span> : null}</label>
      <input
        id={id}
        name={name}
        type={type}
        placeholder={placeholder}
        required={required}
        defaultValue={defaultValue}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className="h-11 w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm text-[var(--wf-foreground)] placeholder:text-[var(--wf-muted-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)] aria-[invalid=true]:border-[var(--wf-destructive)]"
      />
      {hint ? <p id={\`\${id}-hint\`} className="text-xs text-[var(--wf-muted-foreground)]">{hint}</p> : null}
      {error ? <p id={\`\${id}-error\`} className="text-xs font-medium text-[var(--wf-destructive)]">{error}</p> : null}
    </div>
  );
}
`,
  'textarea.tsx': `import * as React from 'react';

export interface TextareaProps {
  label: string;
  name: string;
  rows?: number;
  required?: boolean;
  placeholder?: string;
  hint?: string;
  defaultValue?: string;
}

export function Textarea({ label, name, rows = 4, required, placeholder, hint, defaultValue }: TextareaProps) {
  const id = \`field-\${name}\`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}{required ? <span aria-hidden="true" className="ml-0.5 text-[var(--wf-destructive)]">*</span> : null}</label>
      <textarea
        id={id}
        name={name}
        rows={rows}
        required={required}
        placeholder={placeholder}
        defaultValue={defaultValue}
        aria-describedby={hint ? \`\${id}-hint\` : undefined}
        className="w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 py-2 text-sm text-[var(--wf-foreground)] placeholder:text-[var(--wf-muted-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]"
      />
      {hint ? <p id={\`\${id}-hint\`} className="text-xs text-[var(--wf-muted-foreground)]">{hint}</p> : null}
    </div>
  );
}
`,
  'select.tsx': `import * as React from 'react';

export interface SelectProps {
  label: string;
  name: string;
  options: Array<{ label: string; value: string }>;
  required?: boolean;
  defaultValue?: string;
  hint?: string;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
}

export function Select({ label, name, options, required, defaultValue, hint, value, onChange }: SelectProps) {
  const id = \`field-\${name}\`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}{required ? <span aria-hidden="true" className="ml-0.5 text-[var(--wf-destructive)]">*</span> : null}</label>
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue}
        value={value}
        onChange={onChange}
        aria-describedby={hint ? \`\${id}-hint\` : undefined}
        className="h-11 w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm text-[var(--wf-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {hint ? <p id={\`\${id}-hint\`} className="text-xs text-[var(--wf-muted-foreground)]">{hint}</p> : null}
    </div>
  );
}
`,
  'checkbox.tsx': `import * as React from 'react';

export interface CheckboxProps {
  label: string;
  name: string;
  description?: string;
  defaultChecked?: boolean;
  required?: boolean;
}

export function Checkbox({ label, name, description, defaultChecked, required }: CheckboxProps) {
  const id = \`field-\${name}\`;
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 py-1">
      <input id={id} name={name} type="checkbox" defaultChecked={defaultChecked} required={required} className="mt-0.5 h-5 w-5 rounded border-[var(--wf-border)] accent-[var(--wf-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]" />
      <span className="flex flex-col">
        <span className="text-sm font-medium">{label}</span>
        {description ? <span className="text-xs text-[var(--wf-muted-foreground)]">{description}</span> : null}
      </span>
    </label>
  );
}
`,
  'form-layout.tsx': `import * as React from 'react';

export interface FormLayoutProps {
  title?: string;
  description?: string;
  columns?: 1 | 2;
  statusMessage?: { type: 'success' | 'error'; text: string } | null;
  actions?: React.ReactNode;
  children: React.ReactNode;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
}

export function FormLayout({ title, description, columns = 1, statusMessage, actions, children, onSubmit }: FormLayoutProps) {
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {title ? <h2 className="text-2xl font-semibold tracking-tight">{title}</h2> : null}
      {description ? <p className="text-sm text-[var(--wf-muted-foreground)]">{description}</p> : null}
      {statusMessage ? (
        <div role="status" aria-live="polite" className={\`rounded-md border px-4 py-3 text-sm \${statusMessage.type === 'success' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}\`}>
          {statusMessage.text}
        </div>
      ) : null}
      <div className={columns === 2 ? 'grid grid-cols-1 gap-4 sm:grid-cols-2' : 'flex flex-col gap-4'}>{children}</div>
      {actions ? <div className="flex flex-wrap items-center gap-3 pt-1">{actions}</div> : null}
    </form>
  );
}
`,
};

