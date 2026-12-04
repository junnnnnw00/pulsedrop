"""Beat This! Live, re-implemented for export: a full-sequence causal forward (reference) and a
one-frame streaming step with explicit state (conv tails + attention key/value windows)."""
import math, torch, torch.nn.functional as F
from torch import nn

HEAD = 32

def rms(x, gamma):  # RMSNorm over the last dim
    return x / x.pow(2).sum(-1, keepdim=True).sqrt().clamp_min(1e-12) * (x.shape[-1] ** 0.5) * gamma

def rot(t, freqs, pos):
    """rotary embedding (lucidrains): t (..., n, d), pos (n,) positions"""
    ang = pos[:, None].to(t.dtype) * freqs[None, :]          # n, d/2
    ang = ang.repeat_interleave(2, dim=-1)                   # n, d
    x = t.unflatten(-1, (HEAD // 2, 2))
    rh = torch.stack((-x[..., 1], x[..., 0]), dim=-1).reshape(t.shape)
    return t * ang.cos() + rh * ang.sin()

class Attn(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.h = dim // HEAD
        self.gamma = nn.Parameter(torch.ones(dim))
        self.freqs = nn.Parameter(torch.zeros(HEAD // 2), requires_grad=False)
        self.to_qkv = nn.Linear(dim, dim * 3, bias=False)
        self.to_gates = nn.Linear(dim, self.h)
        self.to_out = nn.Linear(dim, dim, bias=False)

    def qkv(self, x):
        xn = rms(x, self.gamma)
        b, n, _ = x.shape
        qkv = self.to_qkv(xn).reshape(b, n, 3, self.h, HEAD).permute(2, 0, 3, 1, 4)
        return xn, qkv[0], qkv[1], qkv[2]

    def finish(self, xn, out):  # out: b h n d
        g = self.to_gates(xn).permute(0, 2, 1).unsqueeze(-1).sigmoid()
        out = out * g
        b, h, n, d = out.shape
        return self.to_out(out.permute(0, 2, 1, 3).reshape(b, n, h * d))

    def full(self, x, window=None):
        """whole sequence; window=None → everything attends to everything (frequency direction),
        otherwise causal with `window` past positions"""
        xn, q, k, v = self.qkv(x)
        n = x.shape[1]
        pos = torch.arange(n)
        q, k = rot(q, self.freqs, pos), rot(k, self.freqs, pos)
        att = (q @ k.transpose(-1, -2)) / math.sqrt(HEAD)
        if window is not None:
            i, j = pos[:, None], pos[None, :]
            att = att.masked_fill(~((j <= i) & (j >= i - window)), float('-inf'))
        return self.finish(xn, att.softmax(-1) @ v)

    def step(self, x, pk, pv, valid, pos):
        """one new position. pk/pv: b h W d past keys (already rotated to their absolute positions)
        and values, oldest first. valid: how many of them are real. pos: absolute position of the new
        frame as float64, so the rotation angle stays exact however long the stream runs."""
        xn, q, k, v = self.qkv(x)                       # n = 1
        W = pk.shape[2]
        ang = (pos * self.freqs.double()).repeat_interleave(2)   # d
        cos, sin = ang.cos().to(x.dtype), ang.sin().to(x.dtype)
        def r1(t):
            y = t.unflatten(-1, (HEAD // 2, 2))
            rh = torch.stack((-y[..., 1], y[..., 0]), dim=-1).flatten(-2)
            return t * cos + rh * sin
        qr, kr = r1(q), r1(k)
        K = torch.cat([pk, kr], dim=2)                 # W+1
        V = torch.cat([pv, v], dim=2)
        att = (qr @ K.transpose(-1, -2)) / math.sqrt(HEAD)   # b h 1 W+1
        mask = (torch.arange(W + 1) < (W - valid)).to(att.dtype) * -1e9   # empty slots at the start
        att = (att + mask).softmax(-1)
        return self.finish(xn, att @ V), K[:, :, 1:], V[:, :, 1:]

class FF(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.gamma = nn.Parameter(torch.ones(dim))
        self.l1 = nn.Linear(dim, dim * 4)
        self.l2 = nn.Linear(dim * 4, dim)
    def forward(self, x):
        return self.l2(F.gelu(self.l1(rms(x, self.gamma))))

class Block(nn.Module):
    def __init__(self, cin, cout):
        super().__init__()
        self.attnF, self.ffF, self.attnT, self.ffT = Attn(cin), FF(cin), Attn(cin), FF(cin)
        self.conv = nn.Conv2d(cin, cout, (2, 3), (2, 1), bias=False)
        self.bn = nn.BatchNorm2d(cout)

class Live(nn.Module):
    def __init__(self, window):
        super().__init__()
        self.W = window
        self.bn1d = nn.BatchNorm1d(128)
        self.stem = nn.Conv2d(1, 32, (4, 3), (4, 1), bias=False)
        self.bn2d = nn.BatchNorm2d(32)
        self.blocks = nn.ModuleList([Block(32, 64), Block(64, 128), Block(128, 256)])
        self.linear = nn.Linear(1024, 128)
        self.layers = nn.ModuleList([nn.ModuleList([Attn(128), FF(128)]) for _ in range(6)])
        self.out_gamma = nn.Parameter(torch.ones(128))
        self.head = nn.Linear(128, 2)

    # ---------------- reference: whole sequence ----------------
    @staticmethod
    def cconv(conv, x):  # causal in time: pad 2 on the left only
        return conv(F.pad(x, (2, 0)))

    def forward(self, spect):                       # b t 128
        x = self.bn1d(spect.transpose(1, 2)).unsqueeze(1)          # b 1 f t
        x = F.gelu(self.bn2d(self.cconv(self.stem, x)))
        for blk in self.blocks:
            b, c, f, t = x.shape
            y = x.permute(0, 3, 2, 1).reshape(b * t, f, c)         # (b t) f c
            y = y + blk.attnF.full(y)
            y = y + blk.ffF(y)
            y = y.reshape(b, t, f, c).permute(0, 2, 1, 3).reshape(b * f, t, c)   # (b f) t c
            y = y + blk.attnT.full(y, self.W)
            y = y + blk.ffT(y)
            x = y.reshape(b, f, t, c).permute(0, 3, 1, 2)          # b c f t
            x = F.gelu(blk.bn(self.cconv(blk.conv, x)))
        b, c, f, t = x.shape
        x = self.linear(x.permute(0, 3, 1, 2).reshape(b, t, c * f))
        for attn, ff in self.layers:
            x = x + attn.full(x, self.W)
            x = x + ff(x)
        o = self.head(rms(x, self.out_gamma))
        return o[..., 0] + o[..., 1], o[..., 1]     # beat, downbeat logits

    # ---------------- streaming: one frame ----------------
    def state_shapes(self):
        W = self.W
        s = [('c0', (1, 1, 128, 2)), ('c1', (1, 32, 32, 2)), ('c2', (1, 64, 16, 2)), ('c3', (1, 128, 8, 2))]
        for i, (f, c) in enumerate([(32, 32), (16, 64), (8, 128)]):
            s += [(f'fk{i}', (f, c // HEAD, W, HEAD)), (f'fv{i}', (f, c // HEAD, W, HEAD))]
        for i in range(6):
            s += [(f'tk{i}', (1, 4, W, HEAD)), (f'tv{i}', (1, 4, W, HEAD))]
        return s

    def step(self, frame, valid, pos, *state):      # frame: 1 1 128, valid: int64 scalar, pos: float64 scalar
        st = list(state)
        new = []
        x = self.bn1d(frame.transpose(1, 2)).unsqueeze(1)          # 1 1 128 1
        xc = torch.cat([st[0], x], dim=-1); new.append(xc[..., 1:])
        x = F.gelu(self.bn2d(self.stem(xc)))                        # 1 32 32 1
        for i, blk in enumerate(self.blocks):
            b, c, f, t = x.shape
            y = x.permute(0, 3, 2, 1).reshape(b * t, f, c)
            y = y + blk.attnF.full(y)
            y = y + blk.ffF(y)
            y = y.reshape(b, t, f, c).permute(0, 2, 1, 3).reshape(b * f, t, c)
            a, nk, nv = blk.attnT.step(y, st[4 + 2 * i], st[5 + 2 * i], valid, pos)
            y = y + a
            y = y + blk.ffT(y)
            x = y.reshape(b, f, t, c).permute(0, 3, 1, 2)
            xc = torch.cat([st[1 + i], x], dim=-1); new.insert(1 + i, xc[..., 1:])
            x = F.gelu(blk.bn(blk.conv(xc)))
            new += [nk, nv]
        b, c, f, t = x.shape
        x = self.linear(x.permute(0, 3, 1, 2).reshape(b, t, c * f))
        for i, (attn, ff) in enumerate(self.layers):
            a, nk, nv = attn.step(x, st[10 + 2 * i], st[11 + 2 * i], valid, pos)
            x = x + a
            x = x + ff(x)
            new += [nk, nv]
        o = self.head(rms(x, self.out_gamma))
        return (o[0, 0, 0] + o[0, 0, 1], o[0, 0, 1], *new)

def from_checkpoint(ck, window=None):
    hp, sd = ck['hyper_parameters'], ck['state_dict']
    m = Live(window or hp['sw_attention_window_size'])
    def attn(dst, p):
        dst.gamma.data = sd[p + 'norm.gamma']; dst.freqs.data = sd[p + 'rotary_embed.freqs']
        dst.to_qkv.weight.data = sd[p + 'to_qkv.weight']; dst.to_gates.weight.data = sd[p + 'to_gates.weight']
        dst.to_gates.bias.data = sd[p + 'to_gates.bias']; dst.to_out.weight.data = sd[p + 'to_out.0.weight']
    def ff(dst, p):
        dst.gamma.data = sd[p + 'net.0.gamma']; dst.l1.weight.data = sd[p + 'net.1.weight']; dst.l1.bias.data = sd[p + 'net.1.bias']
        dst.l2.weight.data = sd[p + 'net.4.weight']; dst.l2.bias.data = sd[p + 'net.4.bias']
    def bn(dst, p):
        for k in ['weight', 'bias', 'running_mean', 'running_var']: getattr(dst, k).data = sd[p + k]
    F_ = 'model.frontend.'
    bn(m.bn1d, F_ + 'stem.bn1d.'); m.stem.weight.data = sd[F_ + 'stem.conv2d.conv.weight']; bn(m.bn2d, F_ + 'stem.bn2d.')
    for i, blk in enumerate(m.blocks):
        p = f'{F_}blocks.{i}.'
        attn(blk.attnF, p + 'partial.attnF.'); ff(blk.ffF, p + 'partial.ffF.'); attn(blk.attnT, p + 'partial.attnT.'); ff(blk.ffT, p + 'partial.ffT.')
        blk.conv.weight.data = sd[p + 'conv2d.conv.weight']; bn(blk.bn, p + 'norm.')
    m.linear.weight.data = sd[F_ + 'linear.weight']; m.linear.bias.data = sd[F_ + 'linear.bias']
    for i, (a, f) in enumerate(m.layers):
        attn(a, f'model.transformer_blocks.layers.{i}.0.'); ff(f, f'model.transformer_blocks.layers.{i}.1.')
    m.out_gamma.data = sd['model.transformer_blocks.norm.gamma']
    m.head.weight.data = sd['model.task_heads.beat_downbeat_lin.weight']; m.head.bias.data = sd['model.task_heads.beat_downbeat_lin.bias']
    return m.eval(), hp
