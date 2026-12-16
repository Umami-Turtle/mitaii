# Makes the int8 copy of a PaddleOCR recogniser that docs/burned-in-subtitles.md section 9 measured
# (W40, wave 8): dynamic quantisation of the MatMul and Gemm weights only, the convolutions left in
# float32. Same accuracy on the benchmark, 35 % smaller (PP-OCRv6 small: 21.2 → 13.7 MB). Quantising
# the convolutions as well (`--all`) gives 5.5 MB but costs accuracy (1.0 → 2.0 % character errors).
#
# Deterministic: the same input and versions give the same bytes (checked: onnxruntime 1.32.0,
# onnx 1.23.2, Python 3). Run in a virtual environment with those two packages:
#
#   python -m venv target/venv && target/venv/bin/pip install onnxruntime==1.32.0 onnx==1.23.2
#   target/venv/bin/python packages/e2e/ocr-accuracy/quantise.py \
#       target/ocr-accuracy/models/PP-OCRv6_small_rec target/ocr-accuracy/models/PP-OCRv6_small_rec_int8
#
# The folder given holds inference.onnx and inference.yml (as on Hugging Face); the yml is copied.
import os
import shutil
import sys
import tempfile

from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.shape_inference import quant_pre_process

if len(sys.argv) < 3:
    sys.exit('usage: quantise.py <model folder> <output folder> [--all]')
src, out = sys.argv[1], sys.argv[2]
everything = '--all' in sys.argv[3:]
os.makedirs(out, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    pre = os.path.join(tmp, 'pre.onnx')
    quant_pre_process(os.path.join(src, 'inference.onnx'), pre, skip_symbolic_shape=True)
    options = {} if everything else {'op_types_to_quantize': ['MatMul', 'Gemm']}
    quantize_dynamic(pre, os.path.join(out, 'inference.onnx'), weight_type=QuantType.QUInt8, **options)
shutil.copy(os.path.join(src, 'inference.yml'), out)
print(out, os.path.getsize(os.path.join(out, 'inference.onnx')), 'bytes')
