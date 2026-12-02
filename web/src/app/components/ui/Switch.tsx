'use client';

import { useId } from 'react';

export interface SwitchProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  /** A line on what it does, below it and announced with it. */
  help: string;
  testId: string;
  onChange: (checked: boolean) => void;
}

/** A checkbox announced as a switch, its label beside it and a line on what it does below. */
export function Switch({
  checked,
  disabled = false,
  label,
  help,
  testId,
  onChange,
}: SwitchProps) {
  const id = useId();

  return (
    <div className="space-y-1">
      <div className="flex min-h-11 items-center gap-3">
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          data-testid={testId}
          aria-describedby={`${id}-help`}
          onChange={(event) => onChange(event.target.checked)}
          className="h-5 w-5 shrink-0 accent-accent"
        />
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {help}
      </p>
    </div>
  );
}
