# Spike #62, one-off: exports RF-DETR-Seg Small, Medium and Large to ONNX (opset 17, fixed shape), plus smaller copies:
# int8 (dynamic), fp16w (fp16 weights, fp32 arithmetic), q8 and q4 (weight-only MatMulNBits, which WebGPU runs natively).
# Run with Python that has `rfdetr[onnx]`, `onnxruntime` and `onnx_ir`:
#   python scripts/export-rfdetr-seg.py [output folder, default public/ml/rfdetr] [small medium large]
# The .onnx files are large and gitignored; the summary it prints is what the spike records.
import json
import os
import shutil
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer
from rfdetr import RFDETRSegLarge, RFDETRSegMedium, RFDETRSegSmall

SIZES = {"small": RFDETRSegSmall, "medium": RFDETRSegMedium, "large": RFDETRSegLarge}
MB = 1_000_000


def shape_of(value):
    return [dim.dim_value or dim.dim_param for dim in value.type.tensor_type.shape.dim]


def describe(path):
    model = onnx.load(str(path), load_external_data=False)
    return {
        "opset": [each.version for each in model.opset_import if each.domain in ("", "ai.onnx")],
        "inputs": {each.name: shape_of(each) for each in model.graph.input},
        "outputs": {each.name: shape_of(each) for each in model.graph.output},
    }


def fp16_weights(model):
    """Stores every large float weight as fp16 behind a Cast to fp32: half the file, fp32 arithmetic once ORT folds the Casts."""
    casts = []
    for index, weight in enumerate(model.graph.initializer):
        if weight.data_type != TensorProto.FLOAT or np.prod(weight.dims) < 1024:
            continue
        half = numpy_helper.from_array(numpy_helper.to_array(weight).astype(np.float16), f"{weight.name}__fp16")
        casts.append(helper.make_node("Cast", [half.name], [weight.name], to=TensorProto.FLOAT))
        model.graph.initializer[index].CopyFrom(half)
    nodes = casts + list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    return model


def export(size, factory, folder):
    model = factory()
    staging = folder / f"staging-{size}"
    model.export(output_dir=str(staging), opset_version=17)
    fp32 = folder / f"rfdetr-seg-{size}.onnx"
    shutil.move(next(staging.glob("*.onnx")), fp32)
    shutil.rmtree(staging)
    int8 = folder / f"rfdetr-seg-{size}.int8.onnx"
    quantize_dynamic(str(fp32), str(int8), weight_type=QuantType.QInt8)
    fp16w = folder / f"rfdetr-seg-{size}.fp16w.onnx"
    onnx.save(fp16_weights(onnx.load(str(fp32))), str(fp16w))
    files = {"fp32": fp32, "int8": int8, "fp16w": fp16w}
    for bits in (8, 4):
        quantizer = MatMulNBitsQuantizer(onnx.load(str(fp32)), bits=bits, block_size=32, is_symmetric=True)
        quantizer.process()
        files[f"q{bits}"] = folder / f"rfdetr-seg-{size}.q{bits}.onnx"
        quantizer.model.save_model_to_file(str(files[f"q{bits}"]), use_external_data_format=False)
    return {
        "size": size,
        "resolution": model.model_config.resolution,
        "license": model.model_config.license,
        **describe(fp32),
        "mb": {name: round(os.path.getsize(path) / MB, 1) for name, path in files.items()},
    }


def main():
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "public/ml/rfdetr")
    folder.mkdir(parents=True, exist_ok=True)
    wanted = sys.argv[2:] or list(SIZES)
    for size in wanted:
        print(json.dumps(export(size, SIZES[size], folder)), flush=True)


if __name__ == "__main__":
    main()
