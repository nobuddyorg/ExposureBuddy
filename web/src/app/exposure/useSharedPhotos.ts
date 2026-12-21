'use client';

import { useEffect } from 'react';

import {
  isSharedLaunch,
  takeSharedPhotos,
  withoutSharedParam,
} from './sharedPhotos';

/** On a launch from the share sheet, hands the shared files to `receive` once: an empty list when none arrived. */
export function useSharedPhotos(receive: (files: File[]) => void): void {
  useEffect(() => {
    if (!isSharedLaunch(window.location.search)) return;
    // Dropped first, so a reload, or a second run of this effect, does not look for the share again.
    window.history.replaceState(
      window.history.state,
      '',
      withoutSharedParam(window.location.href),
    );
    takeSharedPhotos().then(receive, (error: unknown) => {
      console.error('Reading the shared photos failed:', error);
      receive([]);
    });
  }, [receive]);
}
