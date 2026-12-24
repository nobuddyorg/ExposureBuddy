'use client';

import { useEffect, useState } from 'react';

import { isHelpShortcut } from './helpShortcut';

/** The help dialog's open state, `show()` for a button and Ctrl+/ (Cmd+/) listening on the document. */
export function useHelp() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isHelpShortcut(event)) return;
      event.preventDefault();
      // Inert behind an open dialog: a second one on top would lift that, and one Escape would close both.
      if (document.getElementById('app-root')?.inert) return;
      setOpen(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return { open, setOpen, show: () => setOpen(true) };
}
