// Keeps a picture attached to something that moves on screen, like a hand on
// camera. A small correlation filter learns what is under the picture and
// finds it again in every frame. Runs on this PC only. Nothing is sent anywhere.
(function (root) {
  const N = 64;
  const bits = 6;
  const cos = new Float64Array(N / 2),
    sin = new Float64Array(N / 2),
    flip = new Uint8Array(N),
    hann = new Float64Array(N * N);
  for (let i = 0; i < N / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N);
    sin[i] = Math.sin((2 * Math.PI * i) / N);
  }
  for (let i = 0; i < N; i++)
    for (let b = 0; b < bits; b++)
      if (i & (1 << b)) flip[i] |= 1 << (bits - 1 - b);
  const edge = (i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) hann[y * N + x] = edge(x) * edge(y);

  function line(re, im, at, step, sign) {
    for (let i = 0; i < N; i++) {
      const j = flip[i];
      if (j <= i) continue;
      const a = at + i * step,
        b = at + j * step;
      [re[a], re[b]] = [re[b], re[a]];
      [im[a], im[b]] = [im[b], im[a]];
    }
    for (let half = 1; half < N; half *= 2)
      for (let i = 0; i < N; i += half * 2)
        for (let k = 0; k < half; k++) {
          const t = (k * N) / (half * 2);
          const wr = cos[t],
            wi = -sign * sin[t];
          const a = at + (i + k) * step,
            b = a + half * step;
          const xr = re[b] * wr - im[b] * wi,
            xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
  }
  function fft(re, im, inverse) {
    const sign = inverse ? -1 : 1;
    for (let y = 0; y < N; y++) line(re, im, y * N, 1, sign);
    for (let x = 0; x < N; x++) line(re, im, x, N, sign);
    if (inverse)
      for (let i = 0; i < N * N; i++) {
        re[i] /= N * N;
        im[i] /= N * N;
      }
  }
  // Brightness plus two colour differences. Skin stands out in colour even
  // when a room is as bright as the hand.
  function features(rgba) {
    const channels = [0, 1, 2].map(() => new Float64Array(N * N));
    for (let i = 0; i < N * N; i++) {
      const r = rgba[i * 4],
        g = rgba[i * 4 + 1],
        b = rgba[i * 4 + 2];
      channels[0][i] = (r + 2 * g + b) / 4;
      channels[1][i] = r - g;
      channels[2][i] = b - (r + g) / 2;
    }
    return channels.map((re, n) => {
      let mean = 0,
        power = 0;
      for (const v of re) mean += v;
      mean /= re.length;
      for (const v of re) power += (v - mean) ** 2;
      const scale = Math.max(Math.sqrt(power / re.length), n ? 8 : 4);
      for (let i = 0; i < re.length; i++)
        re[i] = ((re[i] - mean) / scale) * hann[i];
      const im = new Float64Array(N * N);
      fft(re, im);
      return { re, im };
    });
  }
  const goalRe = new Float64Array(N * N),
    goalIm = new Float64Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      goalRe[y * N + x] = Math.exp(
        -((x - N / 2) ** 2 + (y - N / 2) ** 2) / (2 * 2 ** 2),
      );
  fft(goalRe, goalIm);

  class Follower {
    // patches: 64x64 RGBA crops centred on the target, some slightly turned.
    constructor(patches) {
      this.a = [0, 1, 2].map(() => ({
        re: new Float64Array(N * N),
        im: new Float64Array(N * N),
      }));
      this.b = new Float64Array(N * N);
      patches.forEach((p, n) => this.learn(p, 1 / (n + 1)));
    }
    learn(rgba, rate) {
      const f = features(rgba);
      const keep = 1 - rate;
      for (let i = 0; i < N * N; i++) {
        let power = 0;
        for (let c = 0; c < 3; c++) {
          const { re, im } = f[c];
          const a = this.a[c];
          a.re[i] =
            keep * a.re[i] + rate * (goalRe[i] * re[i] + goalIm[i] * im[i]);
          a.im[i] =
            keep * a.im[i] + rate * (goalIm[i] * re[i] - goalRe[i] * im[i]);
          power += re[i] * re[i] + im[i] * im[i];
        }
        this.b[i] = keep * this.b[i] + rate * power;
      }
    }
    // How far the target moved, in patch pixels, and how sure the match is.
    find(rgba) {
      const f = features(rgba);
      const re = new Float64Array(N * N),
        im = new Float64Array(N * N);
      let average = 0;
      for (const v of this.b) average += v;
      const calm = (average / this.b.length) * 0.01 + 1e-6;
      for (let i = 0; i < N * N; i++) {
        for (let c = 0; c < 3; c++) {
          const a = this.a[c],
            z = f[c];
          re[i] += a.re[i] * z.re[i] - a.im[i] * z.im[i];
          im[i] += a.re[i] * z.im[i] + a.im[i] * z.re[i];
        }
        re[i] /= this.b[i] + calm;
        im[i] /= this.b[i] + calm;
      }
      fft(re, im, true);
      let peak = 0;
      for (let i = 1; i < N * N; i++) if (re[i] > re[peak]) peak = i;
      const px = peak % N,
        py = (peak - px) / N;
      let sum = 0,
        square = 0,
        count = 0;
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          if (Math.abs(x - px) < 6 && Math.abs(y - py) < 6) continue;
          const v = re[y * N + x];
          sum += v;
          square += v * v;
          count++;
        }
      const mean = sum / count;
      const spread = Math.sqrt(Math.max(square / count - mean * mean, 1e-12));
      const at = (x, y) => re[((y + N) % N) * N + ((x + N) % N)];
      const bend = (l, m, r) => {
        const d = l - 2 * m + r;
        return d < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0;
      };
      return {
        dx: px - N / 2 + bend(at(px - 1, py), re[peak], at(px + 1, py)),
        dy: py - N / 2 + bend(at(px, py - 1), re[peak], at(px, py + 1)),
        sure: (re[peak] - mean) / spread,
      };
    }
  }
  root.Follower = Follower;
  root.followSize = N;
  if (typeof module !== "undefined")
    module.exports = { Follower, followSize: N };
})(typeof window === "undefined" ? {} : window);
