#!/usr/bin/env python3
"""Baut aus den offenen Real-ESRGAN-Gewichten (BSD-3, xinntao) die ONNX-Modelle fuer Fox Video.

Aufruf: make-models.py realesr-general-x4v3.pth realesr-general-wdn-x4v3.pth AUSGABEORDNER
Eingang  "in"    uint8 [1,h,w,3] RGB, "ki" Staerke 0..1
Ausgang  "out"   uint8 [1,h*s,w*s,3] RGB
"""
import collections, io, os, pickle, sys, zipfile
import numpy as np
import onnx
from onnx import helper as H, numpy_helper as N, TensorProto as T


def load(pth):
    z = zipfile.ZipFile(pth)

    class U(pickle.Unpickler):
        # nur die paar harmlosen Namen erlauben, die in einer Gewichtsdatei vorkommen
        def find_class(self, m, n):
            if n == 'OrderedDict': return collections.OrderedDict
            if n == '_rebuild_tensor_v2':
                return lambda st, off, size, stride, *a: st[off:off + int(np.prod(size))].reshape(size).copy()
            if n == 'FloatStorage': return n
            raise pickle.UnpicklingError(m + '.' + n)

        def persistent_load(self, pid):
            assert pid[1] == 'FloatStorage'
            return np.frombuffer(z.read('archive/data/' + pid[2]), np.float32)
    d = U(io.BytesIO(z.read('archive/data.pkl'))).load()
    return d.get('params_ema') or d['params']


def build(w, scale, half):
    F, dt = (T.FLOAT16, np.float16) if half else (T.FLOAT, np.float32)
    nodes, init = [], []
    c = lambda n, a: (init.append(N.from_array(np.asarray(a), n)), n)[1]
    add = lambda op, i, o, **k: (nodes.append(H.make_node(op, i, [o], name=o + '_n', **k)), o)[1]
    x = add('Cast', ['in'], 'f0', to=F)
    x = add('Transpose', [x], 'f1', perm=[0, 3, 1, 2])
    img = add('Mul', [x, c('k255', np.array(1 / 255, dt))], 'img')
    ids = sorted({int(k.split('.')[1]) for k in w}); x = img
    for i in ids:
        W, B = w['body.%d.weight' % i], w.get('body.%d.bias' % i)
        if B is None:
            x = add('PRelu', [x, c('p%d' % i, W.reshape(-1, 1, 1).astype(dt))], 'x%d' % i)
        else:
            x = add('Conv', [x, c('w%d' % i, W.astype(dt)), c('b%d' % i, B.astype(dt))], 'x%d' % i, kernel_shape=[3, 3], pads=[1] * 4)
    x = add('DepthToSpace', [x], 'ps', blocksize=4, mode='CRD')
    sc = c('sc', np.array([1, 1, 4, 4], np.float32))
    base = add('Resize', [img, '', sc], 'base', mode='nearest', coordinate_transformation_mode='asymmetric', nearest_mode='floor')
    x = add('Add', [x, base], 'sr')
    lin = add('Resize', [img, '', sc], 'lin', mode='linear', coordinate_transformation_mode='half_pixel')
    k = add('Cast', ['ki'], 'kf', to=F)
    x = add('Add', [lin, add('Mul', [add('Sub', [x, lin], 'dif'), k], 'dk')], 'mix')
    if scale == 2: x = add('AveragePool', [x], 'half', kernel_shape=[2, 2], strides=[2, 2])
    x = add('Clip', [x, c('lo', np.array(0, dt)), c('hi', np.array(1, dt))], 'cl')
    x = add('Add', [add('Mul', [x, c('m255', np.array(255, dt))], 'mu'), c('r5', np.array(.5, dt))], 'rd')
    x = add('Transpose', [x], 'nhwc', perm=[0, 2, 3, 1])
    add('Cast', [x], 'out', to=T.UINT8)
    g = H.make_graph(nodes, 'foxvideo', [H.make_tensor_value_info('in', T.UINT8, [1, 'h', 'w', 3]), H.make_tensor_value_info('ki', T.FLOAT, [1])],
                     [H.make_tensor_value_info('out', T.UINT8, [1, 'oh', 'ow', 3])], init)
    m = H.make_model(g, opset_imports=[H.make_opsetid('', 17)], producer_name='FoxVideo'); m.ir_version = 8
    onnx.checker.check_model(m, full_check=True)
    return m


def ncnn_bin(w, f):
    """Gewichte fuer foxki (ncnn): Faltungen als fp16, Rest als fp32. Der Aufbau des Netzes steht in foxki.cpp."""
    with open(f, 'wb') as o:
        for i in sorted({int(k.split('.')[1]) for k in w}):
            W, B = w['body.%d.weight' % i], w.get('body.%d.bias' % i)
            if B is None:
                o.write(W.astype('<f4').tobytes())
            else:
                h = W.astype('<f2').tobytes()
                o.write((0x01306B47).to_bytes(4, 'little') + h + b'\0' * (-len(h) % 4) + B.astype('<f4').tobytes())


gen, wdn, out = load(sys.argv[1]), load(sys.argv[2]), sys.argv[3]
os.makedirs(out, exist_ok=True)
for lvl, a in (('wenig', 0.0), ('mittel', .5), ('stark', 1.0)):
    w = {k: gen[k] * a + wdn[k] * (1 - a) for k in gen}
    ncnn_bin(w, os.path.join(out, lvl + '.bin'))
    for s in (2, 4):
        for half in (True, False):
            f = os.path.join(out, '%s-x%d-%s.onnx' % (lvl, s, 'fp16' if half else 'fp32'))
            onnx.save(build(w, s, half), f); print(f, os.path.getsize(f))
