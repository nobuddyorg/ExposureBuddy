'use client';

import { useRef, useState } from 'react';

import { pageAssetBase } from '../../exposure/ml/assetBase';
import { startRfdetrWorker } from '../../exposure/ml/spike/rfdetrWorker';

// Spike #62 (throwaway, never merged): times RF-DETR-Seg on one photo on this device. English only on purpose.

const SIZES = ['small', 'medium', 'large'] as const;
const FORMATS = {
  fp32: '',
  int8: '.int8',
  fp16w: '.fp16w',
  q8: '.q8',
  q4: '.q4',
} as const;
const PROVIDERS = {
  'webgpu, wasm': ['webgpu', 'wasm'],
  wasm: ['wasm'],
  webgpu: ['webgpu'],
} as const;
const THRESHOLDS = [0.5, 0.3];

interface SpikeResult {
  type: 'done' | 'error';
  message?: string;
  width: number;
  height: number;
  masks: Uint8Array[];
  logs: string[];
  [key: string]: unknown;
}

declare global {
  interface Window {
    spikeLast?: SpikeResult;
  }
}

function overlay(canvas: HTMLCanvasElement, photo: File, result: SpikeResult) {
  void createImageBitmap(photo).then((bitmap) => {
    canvas.width = result.width;
    canvas.height = result.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0, result.width, result.height);
    const pixels = context.getImageData(0, 0, result.width, result.height);
    const mask = result.masks[result.masks.length - 1];
    mask.forEach((value, at) => {
      if (value) pixels.data[at * 4] = 255;
    });
    context.putImageData(pixels, 0, 0);
  });
}

export default function RfdetrSpike() {
  const worker = useRef<Worker | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [size, setSize] = useState<string>('medium');
  const [format, setFormat] = useState<keyof typeof FORMATS>('int8');
  const [providers, setProviders] =
    useState<keyof typeof PROVIDERS>('webgpu, wasm');
  const [tiled, setTiled] = useState(false);
  const [verbose, setVerbose] = useState(false);
  const [int64, setInt64] = useState(false);
  const [report, setReport] = useState('Pick a photo, then Run.');

  const run = () => {
    if (!photo) return;
    worker.current ??= startRfdetrWorker();
    setReport('Running…');
    const started = performance.now();
    worker.current.onmessage = ({ data }: MessageEvent<SpikeResult>) => {
      window.spikeLast = data;
      const wall = ((performance.now() - started) / 1000).toFixed(2);
      const summary = JSON.stringify(
        { wallSeconds: wall, userAgent: navigator.userAgent, ...data },
        (key, value: unknown) =>
          key === 'masks' || key === 'logs' ? undefined : value,
        2,
      );
      const placement = data.logs.filter((line) =>
        /placed on|assigned|fallback|error|webgpu/i.test(line),
      );
      setReport(`${summary}\n\n${placement.join('\n')}`);
      if (data.type === 'done' && canvas.current)
        overlay(canvas.current, photo, data);
    };
    worker.current.postMessage({
      file: photo,
      assetBase: pageAssetBase(),
      modelFile: `rfdetr-seg-${size}${FORMATS[format]}.onnx`,
      providers: PROVIDERS[providers],
      verbose,
      int64,
      longEdge: 1600,
      tiled,
      overlap: 0.25,
      thresholds: THRESHOLDS,
    });
  };

  return (
    <main
      style={{ padding: 16, fontFamily: 'monospace', display: 'grid', gap: 8 }}
    >
      <h1>RF-DETR-Seg spike (#62)</h1>
      <label>
        Photo{' '}
        <input
          data-testid="spike-photo"
          type="file"
          accept="image/*"
          onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
        />
      </label>
      <label>
        Size{' '}
        <select
          data-testid="spike-size"
          value={size}
          onChange={(event) => setSize(event.target.value)}
        >
          {SIZES.map((each) => (
            <option key={each}>{each}</option>
          ))}
        </select>
      </label>
      <label>
        File{' '}
        <select
          data-testid="spike-format"
          value={format}
          onChange={(event) =>
            setFormat(event.target.value as keyof typeof FORMATS)
          }
        >
          {Object.keys(FORMATS).map((each) => (
            <option key={each}>{each}</option>
          ))}
        </select>
      </label>
      <label>
        Providers{' '}
        <select
          data-testid="spike-providers"
          value={providers}
          onChange={(event) =>
            setProviders(event.target.value as keyof typeof PROVIDERS)
          }
        >
          {Object.keys(PROVIDERS).map((each) => (
            <option key={each}>{each}</option>
          ))}
        </select>
      </label>
      <label>
        <input
          data-testid="spike-tiled"
          type="checkbox"
          checked={tiled}
          onChange={(event) => setTiled(event.target.checked)}
        />{' '}
        Tiled (thorough): the whole photo plus overlapping squares at the
        model&apos;s own resolution
      </label>
      <label>
        <input
          data-testid="spike-verbose"
          type="checkbox"
          checked={verbose}
          onChange={(event) => setVerbose(event.target.checked)}
        />{' '}
        Verbose ORT log (node placement; slower)
      </label>
      <label>
        <input
          data-testid="spike-int64"
          type="checkbox"
          checked={int64}
          onChange={(event) => setInt64(event.target.checked)}
        />{' '}
        WebGPU int64 (ep.webgpuexecutionprovider.enableInt64)
      </label>
      <button
        data-testid="spike-run"
        type="button"
        onClick={run}
        disabled={!photo}
      >
        Run
      </button>
      <pre data-testid="spike-report" style={{ whiteSpace: 'pre-wrap' }}>
        {report}
      </pre>
      <canvas
        ref={canvas}
        aria-label="People found, in red"
        style={{ maxWidth: '100%' }}
      />
    </main>
  );
}
