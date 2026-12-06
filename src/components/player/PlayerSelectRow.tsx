'use client';

import { useId } from 'react';

interface PlayerSelectRowProps<T extends string | number> {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  onChange: (value: T) => void;
}

/**
 * Satu baris "label ··· [pilihan ▾]". Select bawaan browser menyesuaikan perangkat sendiri:
 * lembar pilihan di HP, daftar di remote TV, dropdown di desktop.
 */
export function PlayerSelectRow<T extends string | number>({ label, value, options, onChange }: PlayerSelectRowProps<T>) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <label htmlFor={id} className="text-sm text-zinc-200">{label}</label>
      <select
        id={id}
        value={String(value)}
        onChange={(e) => {
          const picked = options.find((opt) => String(opt.value) === e.target.value);
          if (picked) onChange(picked.value);
        }}
        className="min-h-11 max-w-[60%] min-w-0 truncate rounded-lg border border-zinc-600 bg-zinc-900 px-3 text-sm text-white"
      >
        {options.map((opt) => (
          <option key={String(opt.value)} value={String(opt.value)} disabled={opt.disabled}>{opt.label}</option>
        ))}
      </select>
    </div>
  );
}
