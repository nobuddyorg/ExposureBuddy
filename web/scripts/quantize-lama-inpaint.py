# Reproduces public/ml/lama-inpaint.q8.onnx, the model of the learned fill (#71): big-lama (Apache-2.0)
# as Carve's ONNX port, lama_fp32.onnx (fixed 512² input, opset 17), with every Conv and ConvTranspose
# weight stored as int8 with one scale per output channel and dequantized in the graph, so it still computes in float.
# The first and last convolutions (4 channels in, 3 out) stay float: quantizing them tints the fill.
# The batch size is then fixed to 1 and onnxsim folds the shape arithmetic that hung on it, about 7,000 nodes ONNX Runtime
# otherwise works through each time it opens the model; the 64 KB limit keeps the int8 weights from folding back to float.
# Run once, with Python that has onnx 1.24.0, onnxsim 0.9.0 and numpy 2.5.5, on the downloaded port (its SHA-256 is checked
# before anything is written). The same environment writes the same bytes; another may differ in folded sine tables:
#   python -I scripts/quantize-lama-inpaint.py <lama_fp32.onnx> [output folder, default public/ml]
# It prints the input and output shapes, the size and the SHA-256 that docs/explanation/design-decisions.md records.
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxsim
from onnx import helper, numpy_helper

SOURCE_SHA256 = "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6"
MODEL_FILE = "lama-inpaint.q8.onnx"
SMALLEST_QUANTIZED = 4096
FLOAT_CHANNELS = 4
LARGEST_FOLDED = "64KB"


def shape_of(value):
    return [dim.dim_value or dim.dim_param for dim in value.type.tensor_type.shape.dim]


def quantized(weights, axis):
    """Symmetric int8 per output channel: the scale maps each channel's largest magnitude to 127."""
    channels = np.moveaxis(weights, axis, 0).reshape(weights.shape[axis], -1)
    scale = np.abs(channels).max(axis=1) / 127
    scale[scale == 0] = 1
    shape = [1] * weights.ndim
    shape[axis] = -1
    values = np.clip(np.round(weights / scale.reshape(shape)), -127, 127)
    return values.astype(np.int8), scale.astype(np.float32)


def quantize(model):
    weights = {each.name: each for each in model.graph.initializer}
    readers = {}
    for node in model.graph.node:
        for name in node.input:
            readers[name] = readers.get(name, 0) + 1
    dequantizers = []
    for node in model.graph.node:
        if node.op_type not in ("Conv", "ConvTranspose"):
            continue
        name = node.input[1]
        if name not in weights or readers[name] != 1:
            continue
        values = numpy_helper.to_array(weights[name]).astype(np.float32)
        if values.size < SMALLEST_QUANTIZED or min(values.shape[:2]) <= FLOAT_CHANNELS:
            continue
        # ConvTranspose keeps its output channels on the second axis.
        axis = 0 if node.op_type == "Conv" else 1
        values, scale = quantized(values, axis)
        model.graph.initializer.remove(weights[name])
        model.graph.initializer.extend(
            [
                numpy_helper.from_array(values, f"{name}_q8"),
                numpy_helper.from_array(scale, f"{name}_scale"),
                numpy_helper.from_array(np.zeros(values.shape[axis], np.int8), f"{name}_zero"),
            ]
        )
        dequantizers.append(
            helper.make_node(
                "DequantizeLinear",
                [f"{name}_q8", f"{name}_scale", f"{name}_zero"],
                [name],
                axis=axis,
                name=f"{name}_dequantize",
            )
        )
    nodes = dequantizers + list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    return len(dequantizers)


def with_fixed_batch(model):
    """The model for one image at a time, its shape arithmetic folded into constants."""
    for value in [*model.graph.input, *model.graph.output]:
        batch = value.type.tensor_type.shape.dim[0]
        batch.ClearField("dim_param")
        batch.dim_value = 1
    folded, same = onnxsim.simplify(model, tensor_size_threshold=LARGEST_FOLDED)
    if not same:
        sys.exit("The folded model does not answer as the quantized one does.")
    return folded


def main():
    source = Path(sys.argv[1])
    folder = Path(sys.argv[2] if len(sys.argv) > 2 else "public/ml")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        sys.exit(f"{source} has SHA-256 {digest}, not the measured port's {SOURCE_SHA256}.")
    model = onnx.load(str(source))
    count = quantize(model)
    model = with_fixed_batch(model)
    onnx.checker.check_model(model)
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / MODEL_FILE
    onnx.save(model, str(target))
    print(
        json.dumps(
            {
                "file": str(target),
                "quantized": count,
                "inputs": {each.name: shape_of(each) for each in model.graph.input},
                "outputs": {each.name: shape_of(each) for each in model.graph.output},
                "bytes": target.stat().st_size,
                "sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
