// A centered, Blackman-windowed sinc for reducing rates above 48 kHz. Fractional
// phases are precomputed once per input rate; no whole-recording PCM is retained.
const OUTPUT_RATE = 48000, PHASES = 512;
export const FILTER_CONTEXT = 34 / OUTPUT_RATE;
export class DownsampleFilter {
  constructor(rate) {
    this.rate = rate; this.half = Math.ceil(32 * rate / OUTPUT_RATE);
    const cutoff = 0.45 * OUTPUT_RATE / rate;
    this.phases = Array.from({ length: PHASES + 1 }, (_, phase) => {
      const weights = new Float32Array(2 * this.half + 1), fraction = phase / PHASES;
      let sum = 0;
      for (let tap = -this.half; tap <= this.half; tap++) {
        const distance = tap - fraction, x = distance / this.half;
        if (Math.abs(x) >= 1) continue;
        const sinc = distance === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * distance) / (Math.PI * distance);
        const weight = sinc * (0.42 + 0.5 * Math.cos(Math.PI * x) + 0.08 * Math.cos(2 * Math.PI * x));
        weights[tap + this.half] = weight; sum += weight;
      }
      for (let i = 0; i < weights.length; i++) weights[i] /= sum;
      return weights;
    });
  }
  add(data, outputIndex, blocks, sample, position, gain) {
    const index = Math.floor(position), weights = this.phases[Math.round((position - index) * PHASES)];
    let left = 0, right = 0, covered = -this.half - 1;
    for (const block of blocks) {
      if (block.rate !== this.rate) continue;
      const relative = Math.round((block.timestamp - sample.timestamp) * this.rate) - index;
      const first = Math.max(-this.half, relative, covered + 1), last = Math.min(this.half, relative + block.frames - 1);
      const l = block.planes[0], r = block.planes[1] || l;
      for (let tap = first; tap <= last; tap++) {
        const weight = weights[tap + this.half], frame = tap - relative;
        left += l[frame] * weight; right += r[frame] * weight;
      }
      covered = Math.max(covered, last);
    }
    // Missing context (a file boundary or timestamp gap) contributes zero. Centered
    // filtering needs no timestamp shift; ringing must not defeat gain bounds.
    data[outputIndex] += Math.max(-1, Math.min(1, left)) * gain;
    data[outputIndex + 1] += Math.max(-1, Math.min(1, right)) * gain;
  }
}
