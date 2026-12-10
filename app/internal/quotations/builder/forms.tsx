'use client';
import { useState, type ReactNode } from 'react';
import { Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export const compact = 'py-2.5 text-sm';
export function Card({ title, subtitle, children, tone, action }: { title?: string; subtitle?: string; children: ReactNode; tone?: 'internal'; action?: ReactNode }) {
  return <section className={cn('min-w-0 rounded-xl border bg-white p-4 sm:p-5', tone === 'internal' ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200')}>
    {title ? <header className="mb-4 flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="font-semibold text-slate-900">{title}</h3>{subtitle ? <p className="mt-1 text-xs text-slate-600">{subtitle}</p> : null}</div>{action}</header> : null}
    {children}
  </section>;
}
export const Grid = ({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 | 4 }) => <div className={cn('grid min-w-0 gap-3', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-2 lg:grid-cols-3', cols === 4 && 'sm:grid-cols-2 lg:grid-cols-4')}>{children}</div>;

export function Text({ label, value, onChange, id, ...rest }: { label: string; value: string; onChange: (v: string) => void; id: string; type?: string; placeholder?: string; maxLength?: number; error?: string; disabled?: boolean }) {
  return <Input id={id} label={label} className={compact} value={value} onChange={e => onChange(e.target.value)} {...rest} />;
}
export function Num({ label, value, onChange, id, nullable, min = 0, step = 'any', hint, disabled }: { disabled?: boolean; label: string; value: number | null; onChange: (v: number | null) => void; id: string; nullable?: boolean; min?: number; step?: string; hint?: string }) {
  return <div className="min-w-0"><Input id={id} label={label} type="number" inputMode="decimal" min={min} step={step} className={compact} value={value === null ? '' : value} placeholder={nullable ? 'Optional' : '0'} disabled={disabled}
    onChange={e => { const raw = e.target.value; onChange(raw === '' ? (nullable ? null : 0) : Number(raw)); }} />{hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}</div>;
}
export function Area({ label, value, onChange, id, rows = 3, maxLength }: { label: string; value: string; onChange: (v: string) => void; id: string; rows?: number; maxLength?: number }) {
  return <Textarea id={id} label={label} rows={rows} maxLength={maxLength} className="py-2.5 text-sm" value={value} onChange={e => onChange(e.target.value)} />;
}
export function Pick<T extends string>({ label, value, onChange, id, options, disabled }: { disabled?: boolean; label: string; value: T; onChange: (v: T) => void; id: string; options: ReadonlyArray<readonly [T, string]> }) {
  return <Select id={id} label={label} className="py-2.5 text-sm" value={value} disabled={disabled} onChange={e => onChange(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>;
}
export function Check({ label, checked, onChange, id }: { label: string; checked: boolean; onChange: (v: boolean) => void; id: string }) {
  return <label htmlFor={id} className="flex min-h-11 items-center gap-2 text-sm text-slate-700"><input id={id} type="checkbox" className="h-4 w-4 rounded border-slate-400" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>;
}
export const Badge = ({ tone, children }: { tone: 'green' | 'slate' | 'amber' | 'blue' | 'rose'; children: ReactNode }) => <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', { green: 'bg-emerald-100 text-emerald-800', slate: 'bg-slate-100 text-slate-700', amber: 'bg-amber-100 text-amber-800', blue: 'bg-apex-100 text-apex-800', rose: 'bg-rose-100 text-rose-800' }[tone])}>{children}</span>;
export const RemoveButton = ({ onClick, label }: { onClick: () => void; label: string }) => <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={onClick} aria-label={label}>Remove</Button>;
export const lines = (value: string) => value.split('\n').map(l => l.trim()).filter(Boolean);

/** One item per line. Keeps the raw text locally so a trailing newline can be typed. */
export function LinesArea({ label, value, onChange, id, rows = 4, max = 40 }: { label: string; value: string[]; onChange: (v: string[]) => void; id: string; rows?: number; max?: number }) {
  const joined = value.join('\n');
  const [text, setText] = useState(joined);
  const [seen, setSeen] = useState(joined);
  // Resync only when the parent value changed from outside (e.g. a day was moved), not on every keystroke.
  if (joined !== seen) { setSeen(joined); if (lines(text).join('\n') !== joined) setText(joined); }
  return <Textarea id={id} label={label} rows={rows} className="py-2.5 text-sm" value={text} onChange={e => { setText(e.target.value); onChange(lines(e.target.value).slice(0, max)); }} />;
}
