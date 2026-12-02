# Reproduces public/ml/rfdetr-seg-small.q8.onnx, the people model: RF-DETR-Seg Small (Apache-2.0) exported to ONNX at
# opset 17 with a fixed 384² input, then its MatMul weights quantised to 8 bits (MatMulNBits, block 32, symmetric).
# Run once, with Python that has `rfdetr[onnx]`, `onnxruntime` and `onnx_ir` (the weights download from rfdetr's host):
#   python scripts/export-rfdetr-seg.py [output folder, default public/ml]
# It prints the input and output shapes, the size and the SHA-256 that docs/explanation/design-decisions.md records.
import hashlib
import json
import sys
import tempfile
from pathlib import Path

import onnx
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer
from rfdetr import RFDETRSegSmall

MODEL_FILE = "rfdetr-seg-small.q8.onnx"


def shape_of(value):
    return [dim.dim_value or dim.dim_param for dim in value.type.tensor_type.shape.dim]


def export(folder):
    model = RFDETRSegSmall()
    with tempfile.TemporaryDirectory() as staging:
        model.export(output_dir=staging, opset_version=17)
        fp32 = onnx.load(str(next(Path(staging).glob("*.onnx"))))
    quantizer = MatMulNBitsQuantizer(fp32, bits=8, block_size=32, is_symmetric=True)
    quantizer.process()
    target = folder / MODEL_FILE
    quantizer.model.save_model_to_file(str(target), use_external_data_format=False)
    saved = onnx.load(str(target), load_external_data=False)
    return {
        "file": str(target),
        "resolution": model.model_config.resolution,
        "license": model.model_config.license,
        "inputs": {each.name: shape_of(each) for each in saved.graph.input},
        "outputs": {each.name: shape_of(each) for each in saved.graph.output},
        "bytes": target.stat().st_size,
        "sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
    }


def main():
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "public/ml")
    folder.mkdir(parents=True, exist_ok=True)
    print(json.dumps(export(folder), indent=2))


if __name__ == "__main__":
    main()
