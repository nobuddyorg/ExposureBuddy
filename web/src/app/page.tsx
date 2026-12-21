'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { APP_VERSION } from './appVersion';
import AppShell from './components/AppShell';
import PhotoPicker from './components/PhotoPicker';
import PipelineError from './components/PipelineError';
import Progress from './components/Progress';
import SingleProgress from './components/Single/SingleProgress';
import SingleResult from './components/Single/SingleResult';
import Result from './components/Result';
import {
  readDeviceProfile,
  type DeviceNavigator,
} from './exposure/deviceProfile';
import {
  diagnosticReport,
  singleDiagnosticReport,
} from './exposure/diagnostics';
import { isPipelineSupported } from './exposure/support';
import {
  DEFAULT_BURST_SETTINGS,
  DEFAULT_SINGLE_DETAIL,
  moversOf,
  type BurstSettings,
  type MoversChoice,
} from './exposure/moversChoice';
import {
  readSizePreference,
  storeSizePreference,
  type SizePreference,
} from './exposure/sizePreference';
import { useExposure } from './exposure/useExposure';
import { usePickedPhotos } from './exposure/usePickedPhotos';
import { useSharedPhotos } from './exposure/useSharedPhotos';
import { useSinglePhoto } from './exposure/useSinglePhoto';
import {
  photoSizeOrTypical,
  useReferenceSize,
} from './exposure/useReferenceSize';
import { useShotDate } from './exposure/useShotDate';
import { browserWorkerFactory } from './exposure/workerFactory';
import { useLeaveWarning } from './useLeaveWarning';
import { useWakeLock } from './useWakeLock';
import type { DetectionDetail } from './vision/effects/detectionDetail';
import type { OutputQuality } from './vision/pipeline/budget';

const subscribeToNothing = () => () => {};
// The prerender's stand-in: a desktop with no reported memory, replaced by the real navigator on the client.
const NO_NAVIGATOR: DeviceNavigator = { maxTouchPoints: 0 };
const readSupport = () => isPipelineSupported();
// Prerendered as supported: the notice only shows once the client has looked.
const assumeSupported = () => true;

/** The one screen: picker, progress, result or error, driven by the pipeline hook. */
export default function Home() {
  // Read lazily: the page is prerendered to static HTML, where there is no browser to ask.
  const [device] = useState(() =>
    readDeviceProfile(
      typeof navigator === 'undefined' ? NO_NAVIGATOR : navigator,
    ),
  );
  const supported = useSyncExternalStore(
    subscribeToNothing,
    readSupport,
    assumeSupported,
  );
  const exposure = useExposure(browserWorkerFactory, device);
  const single = useSinglePhoto(browserWorkerFactory, device);
  const picked = usePickedPhotos();
  // A share lands on a fresh page, before any run: there is nothing yet for changePhotos to forget.
  useSharedPhotos(picked.addShared);
  // Empty: the reference position is −1, which `at` answers with undefined.
  const referencePhoto = picked.photos.at(picked.reference);
  const referenceSize = useReferenceSize(referencePhoto);
  const shotDate = useShotDate(referencePhoto);
  // The settings last used, so going back from a result to change one keeps the others.
  const [burstSettings, setBurstSettings] = useState<BurstSettings>(
    DEFAULT_BURST_SETTINGS,
  );
  const [singleDetail, setSingleDetail] = useState<DetectionDetail>(
    DEFAULT_SINGLE_DETAIL,
  );
  // Prerendered as the device's choice: the stored one is read on the client, before any photo shows the select.
  const [size, setSize] = useState<SizePreference>(() =>
    typeof window === 'undefined' ? 'device' : readSizePreference(),
  );
  const chooseSize = (quality: OutputQuality) => {
    setSize(quality);
    storeSizePreference(quality);
  };

  const combine = (quality: OutputQuality, movers: MoversChoice) => {
    setBurstSettings({ movers });
    exposure.start(
      {
        files: picked.photos.map((photo) => photo.file),
        reference: picked.reference,
        movers: moversOf(movers),
      },
      quality,
    );
  };
  // Arrows over the hook's methods: the controller is an object, and unbound-method has a point.
  const backToPicker = () => {
    exposure.reset();
    single.reset();
  };
  // What the runs worked out belongs to the photos and the reference they had: any change to either drops it.
  const changePhotos =
    <Args extends unknown[]>(change: (...args: Args) => void) =>
    (...args: Args) => {
      exposure.forget();
      change(...args);
    };
  const clearPhotos = changePhotos(picked.clear);
  const newPhotos = () => {
    backToPicker();
    clearPhotos();
  };
  const singlePhoto = (detail: DetectionDetail, quality: OutputQuality) => {
    setSingleDetail(detail);
    if (referencePhoto)
      single.start(referencePhoto.file, {
        detail,
        quality,
        source: photoSizeOrTypical(referenceSize),
      });
  };

  // Only one of the two runs is ever off idle: starting either one needs the picker, which only idle shows.
  const status =
    single.state.status === 'idle'
      ? exposure.state.status
      : single.state.status;
  const { state } = exposure;
  useFocusOnScreenChange(status);
  useWakeLock(status === 'running');
  useLeaveWarning(status === 'running');
  return (
    <AppShell>
      {status === 'idle' && (
        <PhotoPicker
          photos={picked.photos}
          reference={picked.reference}
          notice={picked.notice}
          unsupported={!supported}
          referenceSize={referenceSize}
          device={device}
          initialSettings={burstSettings}
          initialDetail={singleDetail}
          initialSize={size}
          onAdd={changePhotos(picked.add)}
          onRemove={changePhotos(picked.remove)}
          onChooseReference={changePhotos(picked.chooseReference)}
          onClear={clearPhotos}
          onChooseSize={chooseSize}
          onCombine={combine}
          onSinglePhoto={singlePhoto}
        />
      )}
      {state.status === 'running' && (
        <Progress
          progress={state.progress}
          photo={referencePhoto?.file}
          millisecondsLeft={state.millisecondsLeft}
          onCancel={backToPicker}
        />
      )}
      {single.state.status === 'running' && (
        <SingleProgress
          progress={single.state.progress}
          photo={referencePhoto?.file}
          millisecondsLeft={single.state.millisecondsLeft}
          onCancel={backToPicker}
        />
      )}
      {single.state.status === 'ready' && (
        <SingleResult
          result={single.state.result}
          onChangeSettings={backToPicker}
          onNewPhotos={newPhotos}
          shotDate={shotDate}
        />
      )}
      {single.state.status === 'failed' && (
        <PipelineError
          failure={single.state.failure}
          onRetry={backToPicker}
          diagnostics={singleDiagnosticReport({
            version: APP_VERSION,
            userAgent: navigator.userAgent,
            device,
            run: single.state,
          })}
        />
      )}
      {state.status === 'ready' && (
        <Result
          result={state.result}
          totalCount={picked.photos.length}
          onChangeSettings={backToPicker}
          onNewPhotos={newPhotos}
          shotDate={shotDate}
        />
      )}
      {state.status === 'failed' && (
        <PipelineError
          failure={state.failure}
          onRetry={backToPicker}
          diagnostics={diagnosticReport({
            version: APP_VERSION,
            userAgent: navigator.userAgent,
            device,
            run: state,
          })}
        />
      )}
    </AppShell>
  );
}

/** Moves focus to the main landmark when the screen changes: the control that was focused has just unmounted. */
function useFocusOnScreenChange(status: string) {
  const previous = useRef(status);
  useEffect(() => {
    if (previous.current === status) return;
    previous.current = status;
    document.getElementById('main-content')?.focus();
  }, [status]);
}
