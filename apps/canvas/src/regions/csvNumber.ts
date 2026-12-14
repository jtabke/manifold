/** Shared worksheet and worker rules for numeric CSV observations. */
export const numericCell = (raw: string) =>
  raw.length <= 100 &&
  /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(raw.trim()) &&
  Number.isFinite(Number(raw)) &&
  Math.abs(Number(raw)) <= 1e12;
