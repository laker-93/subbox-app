"""Export Beat This! final0 to ONNX (one 1500-frame chunk in, beat/downbeat logits out) and check it against torch.
  onnx_export.py OUT.onnx"""
import sys, time
import numpy as np, torch
from beat_this.inference import load_model
out = sys.argv[1]
m = load_model('final0', 'cpu')
class W(torch.nn.Module):
    def __init__(s, m): super().__init__(); s.m = m
    def forward(s, x):
        p = s.m(x); return p['beat'], p['downbeat']
w = W(m).eval()
x = torch.randn(1, 1500, 128).abs()
with torch.inference_mode():
    rb, rd = w(x)
torch.onnx.export(w, (x,), out, input_names=['spect'], output_names=['beat', 'downbeat'],
                  dynamic_axes={'spect': {1: 'frames'}, 'beat': {1: 'frames'}, 'downbeat': {1: 'frames'}}, opset_version=17, dynamo=False)
import onnxruntime as ort
so = ort.SessionOptions(); so.intra_op_num_threads = 1; so.inter_op_num_threads = 1
s = ort.InferenceSession(out, so, providers=['CPUExecutionProvider'])
ob, od = s.run(None, {'spect': x.numpy()})
print('max diff beat', float(np.abs(ob - rb.numpy()).max()), 'downbeat', float(np.abs(od - rd.numpy()).max()))
torch.set_num_threads(1)
t = time.process_time()
with torch.inference_mode():
    for _ in range(3): w(x)
print('torch 1 chunk cpu_s', round((time.process_time() - t) / 3, 3))
t = time.process_time()
for _ in range(3): s.run(None, {'spect': x.numpy()})
print('onnx  1 chunk cpu_s', round((time.process_time() - t) / 3, 3))
