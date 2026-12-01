/**
 * Compares two semver strings (with optional leading "v" and prerelease tags
 * like "3.0.5-beta" or "3.0.0-beta.2").
 * Returns > 0 if `a > b`, < 0 if `a < b`, or 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (raw: string): { nums: number[]; pre: string[] } => {
    const clean = raw.trim().replace(/^v/i, '');
    const [core, prePart] = clean.split('-', 2);
    const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
    while (nums.length < 3) nums.push(0);
    const pre = prePart ? prePart.split('.') : [];
    return { nums, pre };
  };

  const pa = parse(a);
  const pb = parse(b);

  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) {
      return pa.nums[i] - pb.nums[i];
    }
  }

  // Stable release (no prerelease) is newer than a prerelease of the same version
  if (pa.pre.length === 0 && pb.pre.length > 0) return 1;
  if (pa.pre.length > 0 && pb.pre.length === 0) return -1;

  const maxLen = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < maxLen; i++) {
    const sa = pa.pre[i];
    const sb = pb.pre[i];
    if (sa === undefined) return -1;
    if (sb === undefined) return 1;
    const na = /^\d+$/.test(sa) ? parseInt(sa, 10) : null;
    const nb = /^\d+$/.test(sb) ? parseInt(sb, 10) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na - nb;
    } else if (sa !== sb) {
      return sa.localeCompare(sb);
    }
  }

  return 0;
}
