'use client';

import { useEffect, useRef } from 'react';

import {
  discardSharedPhotos,
  isSharedLaunch,
  takeSharedPhotos,
  withoutSharedParam,
} from './sharedPhotos';

/** On a launch from the share sheet, hands the shared files to `receive` once, an empty list when none arrived; any other launch deletes a share no page ever took. */
export function useSharedPhotos(receive: (files: File[]) => void): void {
  const taking = useRef(false);
  useEffect(() => {
    if (!isSharedLaunch(window.location.search)) {
      // React runs this twice in development, and the first run dropped the marker: the share it is still reading must stay.
      if (taking.current) return;
      discardSharedPhotos().catch((error: unknown) => {
        console.error('Deleting an untaken share failed:', error);
      });
      return;
    }
    taking.current = true;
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
