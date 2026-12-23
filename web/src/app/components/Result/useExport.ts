'use client';

import { useRef, useState, useSyncExternalStore, type RefObject } from 'react';

import { withShotDate, type ShotDate } from '../../exposure/exifDate';
import { isAbortError } from '../../exposure/workerPort';
import type { RgbaImage } from '../../vision/types';
import { canShareFiles, type FileSharer } from './canShareFiles';
import { canvasToJpeg, saveBlob } from './canvasExport';
import { errorMessage } from './errorMessage';
import { exportFileName } from './exportFileName';

export type ExportStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saved'; readonly name: string }
  | { readonly kind: 'share_failed'; readonly name: string }
  | { readonly kind: 'failed'; readonly message: string };

export interface ExportController {
  /** Known only after mount: the prerender never sees a navigator. */
  readonly shareSupported: boolean;
  readonly status: ExportStatus;
  /** Whether this very picture has been saved or handed to the share sheet; a changed one has not. */
  readonly exported: boolean;
  download: () => Promise<void>;
  share: (title: string) => Promise<void>;
}

export interface ExportOptions {
  /** The picture an export is of, never the photo compare shows: a new one is unsaved, and earlier notices go. */
  readonly picture: RgbaImage;
  /** When the reference photo was taken; the saved JPEG carries it, and nothing else about the photos. */
  readonly shotDate?: ShotDate;
  readonly sharer?: FileSharer;
  readonly save?: (blob: Blob, name: string) => void | Promise<void>;
  readonly now?: () => Date;
}

const JPEG_TYPE = 'image/jpeg';
const UNDATED: ShotDate = { kind: 'undated' };
const IDLE: ExportStatus = { kind: 'idle' };

// Share support never changes while the page lives, so there is nothing to subscribe to.
const subscribeToNothing = () => () => {};

const probeFile = () => new File([], 'probe.jpg', { type: JPEG_TYPE });

type ShareOutcome = 'shared' | 'dismissed' | 'refused';

async function offerTo(
  share: (data: ShareData) => Promise<void>,
  data: ShareData,
): Promise<ShareOutcome> {
  try {
    await share(data);
    return 'shared';
  } catch (error) {
    return isAbortError(error) ? 'dismissed' : 'refused';
  }
}

/** Runs one piece of work at a time: asked again while one is pending, as by a double tap, it does nothing. */
function useOneAtATime() {
  const busy = useRef(false);
  return async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await work();
    } finally {
      busy.current = false;
    }
  };
}

/** What became of one picture; another picture starts over, so neither its notice nor its safety carries over. */
interface ExportLog {
  readonly picture: RgbaImage;
  readonly status: ExportStatus;
  readonly exported: boolean;
}

const untouched = (picture: RgbaImage): ExportLog => ({
  picture,
  status: IDLE,
  exported: false,
});

/** The log of `picture`, and how to add to it; what arrives once another picture is shown is dropped. */
function useExportLog(picture: RgbaImage) {
  const [log, setLog] = useState(() => untouched(picture));
  if (log.picture !== picture) setLog(untouched(picture));
  const note = (change: Partial<Pick<ExportLog, 'status' | 'exported'>>) =>
    setLog((current) =>
      current.picture === picture ? { ...current, ...change } : current,
    );
  return { log, note };
}

/** Save and share for the canvas in `canvasRef`, which shows `picture`; the sharer, the save flow and the clock are injectable. */
export function useExport(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  {
    picture,
    shotDate = UNDATED,
    sharer,
    save = saveBlob,
    now = () => new Date(),
  }: ExportOptions,
): ExportController {
  const { log, note } = useExportLog(picture);
  // One each: a share sheet that never answers must not block saving.
  const oneDownload = useOneAtATime();
  const oneShare = useOneAtATime();
  // Read as an external store: the prerender answers false, the client re-renders with its navigator's answer.
  const shareSupported = useSyncExternalStore(
    subscribeToNothing,
    () => canShareFiles(sharer ?? navigator, probeFile()),
    () => false,
  );

  const encode = async () => {
    const canvas = canvasRef.current;
    if (!canvas) throw new Error('There is no canvas to export yet.');
    const jpeg = new Uint8Array(
      await (await canvasToJpeg(canvas)).arrayBuffer(),
    );
    return new File([withShotDate(jpeg, shotDate)], exportFileName(now()), {
      type: JPEG_TYPE,
    });
  };

  const saveAs = async (kind: 'saved' | 'share_failed', file: File) => {
    await save(file, file.name);
    note({ exported: true, status: { kind, name: file.name } });
  };

  // A dismissed save dialog saved nothing, so there is nothing to report.
  const report = (error: unknown) =>
    note({
      status: isAbortError(error)
        ? IDLE
        : { kind: 'failed', message: errorMessage(error) },
    });

  const download = () =>
    oneDownload(async () => {
      await saveAs('saved', await encode());
    }).catch(report);

  const share = async (title: string) => {
    const target = sharer ?? navigator;
    // The share button is hidden then; nothing was handed anywhere, so nothing counts as exported.
    if (!target.share) return;
    const hand = target.share.bind(target);
    await oneShare(async () => {
      const file = await encode();
      const outcome = await offerTo(hand, { files: [file], title });
      if (outcome === 'shared') note({ exported: true });
      // A dismissed share sheet is not a failure; a refusal falls back to a plain save.
      if (outcome === 'refused') await saveAs('share_failed', file);
    }).catch(report);
  };

  const { status, exported } = log;
  return { shareSupported, status, exported, download, share };
}
