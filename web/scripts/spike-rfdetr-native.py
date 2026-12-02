# Spike #62: RF-DETR-Seg people masks with native onnxruntime (CPU), the same preprocessing and post-processing as the
# browser harness, written where people.benchmark.test.ts scores them: benchmark/segmented/<variant>/<photo>.{mask,json}.
# usage: [LONG_EDGE=1600] python scripts/spike-rfdetr-native.py . SIZE FORMAT(fp32 int8 fp16w q8 q4) single|tiled [threads]
# then score: npx vitest run --config vitest.benchmark.config.mts people.benchmark
import json
import os
import math
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
import torch.nn.functional as F
from PIL import Image

LONG_EDGE = int(os.environ.get("LONG_EDGE", "1600"))
OVERLAP = 0.25
THRESHOLDS = (0.5, 0.3)
PERSON = 1
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def plan_axis(length, tile):
    if length <= tile:
        return [(0, length)]
    count = math.ceil((length - tile) / (tile * (1 - OVERLAP))) + 1
    step = (length - tile) / (count - 1)
    return [(round(i * step), tile) for i in range(count)]


def plan_tiles(width, height, tile):
    return [(x, y, w, h) for (y, h) in plan_axis(height, tile) for (x, w) in plan_axis(width, tile)]


def to_input(rgb, region, resolution):
    x, y, w, h = region
    crop = torch.from_numpy(np.ascontiguousarray(rgb[y : y + h, x : x + w])).permute(2, 0, 1)[None].float() / 255
    resized = F.interpolate(crop, size=(resolution, resolution), mode="bilinear", align_corners=False, antialias=False)
    normalized = (resized[0].permute(1, 2, 0).numpy() - MEAN) / STD
    return normalized.transpose(2, 0, 1)[None].astype(np.float32)


def paint(outputs, region, marks):
    _, labels, masks = outputs
    x, y, w, h = region
    person = 1 / (1 + np.exp(-labels[0, :, PERSON]))
    for threshold, mark in zip(THRESHOLDS, marks):
        kept = np.where(person > threshold)[0]
        if kept.size == 0:
            continue
        logits = F.interpolate(torch.from_numpy(masks[0, kept][None]), size=(h, w), mode="bilinear", align_corners=False)
        mark[y : y + h, x : x + w] |= (logits[0] > 0).any(0).numpy()


def main():
    web, size, fmt, mode = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
    threads = int(sys.argv[5]) if len(sys.argv) > 5 else 1
    suffix = "" if fmt == "fp32" else f".{fmt}"
    model = web / "public" / "ml" / "rfdetr" / f"rfdetr-seg-{size}{suffix}.onnx"
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    started = time.perf_counter()
    session = ort.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])
    load = time.perf_counter() - started
    resolution = session.get_inputs()[0].shape[2]
    photos = web / "benchmark" / "plain" / "detection"
    for photo in sorted(photos.glob("*.jpg")):
        image = Image.open(photo).convert("RGB")
        scale = LONG_EDGE / max(image.size)
        width, height = round(image.width * scale), round(image.height * scale)
        rgb = np.asarray(image.resize((width, height), Image.LANCZOS))
        regions = [(0, 0, width, height)]
        if mode == "tiled":
            regions += plan_tiles(width, height, resolution)
        marks = [np.zeros((height, width), bool) for _ in THRESHOLDS]
        pass_seconds = []
        started = time.perf_counter()
        for region in regions:
            tensor = to_input(rgb, region, resolution)
            before = time.perf_counter()
            outputs = session.run(None, {"input": tensor})
            pass_seconds.append(time.perf_counter() - before)
            paint(outputs, region, marks)
        seconds = time.perf_counter() - started
        for threshold, mark in zip(THRESHOLDS, marks):
            variant = f"native-{size}-{fmt}-{mode}{'' if LONG_EDGE == 1600 else LONG_EDGE}-t{int(threshold * 100)}"
            folder = web / "benchmark" / "segmented" / variant
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{photo.stem}.mask").write_bytes((mark * 255).astype(np.uint8).tobytes())
            record = {
                "photo": photo.name,
                "detail": variant,
                "width": width,
                "height": height,
                "found": bool(mark.any()),
                "detectionLongEdge": LONG_EDGE,
                "seconds": seconds,
                "passes": len(regions),
                "secondsPerPass": sum(pass_seconds) / len(pass_seconds),
                "loadSeconds": load,
                "threads": threads,
            }
            (folder / f"{photo.stem}.json").write_text(json.dumps(record, indent=2) + "\n")
        print(f"{size} {fmt} {mode} {photo.name}: {len(regions)} passes, {seconds:.1f} s, {np.mean(pass_seconds):.2f} s/pass", flush=True)


if __name__ == "__main__":
    main()
