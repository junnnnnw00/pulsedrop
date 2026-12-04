"""Convert a Beat This! Live checkpoint (https://github.com/CPJKU/beat_this_live, MIT) into the
one-frame streaming ONNX graph the app runs.

    pip install torch onnx onnxscript onnxruntime
    python export.py beat_this_live.ckpt ../../public/models/beat_this_live

Writes <out>.onnx (weights inside) and <out>.json (attention window, label shift, state tensors).
"""
import torch, numpy as np, onnxruntime as ort, onnx, json, sys, time, os
from load import load
from model import from_checkpoint

class Step(torch.nn.Module):
    def __init__(s, m): super().__init__(); s.m = m
    def forward(s, frame, valid, pos, *state): return s.m.step(frame, valid, pos, *state)

ckpt, out = sys.argv[1], sys.argv[2]
W = int(sys.argv[3]) if len(sys.argv) > 3 else 256   # attention window in frames (the authors' streaming code keeps 256)
m, hp = from_checkpoint(load(ckpt), W)
shapes = m.state_shapes(); names = [n for n, _ in shapes]
st = [torch.randn(s) * 0.1 for _, s in shapes]
frame = torch.randn(1, 1, 128); valid = torch.tensor(200); pos = torch.tensor(123456.0, dtype=torch.float64)
path = out + '.onnx'
for f in (path, path + '.data'):
    if os.path.exists(f): os.remove(f)
torch.onnx.export(Step(m), (frame, valid, pos, *st), path, input_names=['frame', 'valid', 'pos'] + names,
                  output_names=['beat', 'downbeat'] + ['n_' + n for n in names], opset_version=18, dynamo=True)
onnx.save(onnx.load(path), path, save_as_external_data=False)
if os.path.exists(path + '.data'): os.remove(path + '.data')
so = ort.SessionOptions(); so.intra_op_num_threads = 1
s = ort.InferenceSession(path, so)
with torch.no_grad(): ref = m.step(frame, valid, pos, *st)
feeds = {'frame': frame.numpy(), 'valid': np.array(200, dtype=np.int64), 'pos': np.array(123456.0), **{n: t.numpy() for n, t in zip(names, st)}}
err = max(float(np.abs(g - r.numpy()).max()) for g, r in zip(s.run(None, feeds), ref))
t0 = time.time()
for _ in range(100): s.run(None, feeds)
print(f"window {m.W}, label shift {hp['label_shift']}, max |onnx - torch| {err:.2e}, {os.path.getsize(path)/1e6:.1f} MB, {(time.time()-t0)*10:.1f} ms per frame on one thread")
json.dump({'window': m.W, 'labelShift': hp['label_shift'], 'state': [[n, list(sh)] for n, sh in shapes]}, open(out + '.json', 'w'))
