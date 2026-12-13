/** Axis math runs in display units so a log axis never takes the logarithm
 * of a base temperature when the labels are temperatures in degrees Celsius. */
export function linkedScale(low: number, high: number, log: boolean) {
  if (
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    high <= low ||
    (log && low <= 0)
  )
    return;
  const encode = log ? Math.log10 : (v: number) => v;
  const decode = log ? (v: number) => 10 ** v : (v: number) => v;
  const lo = encode(low),
    hi = encode(high);
  if (!(hi > lo)) return;
  const span = hi - lo;
  const fraction = (v: number) =>
    Number.isFinite(span)
      ? (encode(v) - lo) / span
      : (encode(v) / 2 - lo / 2) / (hi / 2 - lo / 2);
  const value = (t: number) =>
    t <= 0 ? low : t >= 1 ? high : decode(lo * (1 - t) + hi * t);
  const ticks = (count: number) => {
    const step = span / (count - 1);
    const magnitude = 10 ** Math.floor(Math.log10(step));
    const interval =
      log && span >= 1
        ? Math.max(1, Math.ceil(step))
        : ([1, 2, 2.5, 5, 10].find((n) => n * magnitude >= step) ?? 10) *
          magnitude;
    const first = Math.ceil(lo / interval);
    const labels: number[] = [];
    // Bound the iteration even for extreme magnitudes or subnormal spans.
    for (let i = 0; i < count && Number.isFinite(first); i++) {
      const n = decode((first + i) * interval);
      if (n >= low && n <= high && n !== labels.at(-1)) labels.push(n);
    }
    return labels.length > 1 ? labels : [low, high];
  };
  return {
    low,
    high,
    log,
    fraction,
    value,
    ticks,
    contains: (v: number) => v >= low && v <= high,
  };
}

export function autoScale(values: number[], log: boolean) {
  const visible = values.filter((v) => Number.isFinite(v) && (!log || v > 0));
  if (!visible.length) return;
  const min = Math.min(...visible),
    max = Math.max(...visible);
  if (min === max) {
    if (log)
      return linkedScale(
        Math.max(Number.MIN_VALUE, min / 2),
        Math.min(Number.MAX_VALUE, max * 2),
        true,
      );
    const delta = Math.abs(min) * 0.05 || 1;
    return linkedScale(
      Math.max(-Number.MAX_VALUE, min - delta),
      Math.min(Number.MAX_VALUE, max + delta),
      false,
    );
  }
  if (log) return linkedScale(min, max, true);
  const gap = max * 0.06 - min * 0.06;
  return linkedScale(
    Number.isFinite(min - gap) ? min - gap : min,
    Number.isFinite(max + gap) ? max + gap : max,
    false,
  );
}
