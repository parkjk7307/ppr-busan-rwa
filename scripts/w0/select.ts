/** W0 확인 번호 고르기와 앞 확인 자동 추가 (R2) */
export const ALL_CHECKS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** 확인 번호별로 먼저 돌아야 하는 확인 */
export const DEPENDS: Record<number, number[]> = {
  1: [], 2: [], 3: [2], 4: [2, 3], 5: [2, 3], 6: [2], 7: [2, 3], 8: [2, 3], 9: [2, 5],
};

export function parseOnly(arg: string | undefined): number[] {
  if (arg === undefined) return [...ALL_CHECKS];
  const set = new Set<number>();
  const max = ALL_CHECKS[ALL_CHECKS.length - 1];
  const num = (t: string) => {
    if (!/^\d+$/.test(t)) throw new Error(`--only 값이 올바르지 않음: "${t}"`);
    const n = Number(t);
    if (n < 1 || n > max) throw new Error(`--only 번호는 1~${max}: "${t}"`);
    return n;
  };
  for (const part of arg.split(',')) {
    const m = part.trim().match(/^(\d+)-(\d+)$/);
    if (m) {
      const a = num(m[1]), b = num(m[2]);
      if (a > b) throw new Error(`--only 범위가 거꾸로임: "${part}"`);
      for (let i = a; i <= b; i++) set.add(i);
    } else set.add(num(part.trim()));
  }
  return [...set].sort((a, b) => a - b);
}

export function expandWithDeps(picked: number[]): { order: number[]; auto: number[] } {
  const all = new Set<number>(picked);
  const walk = (n: number) => {
    for (const d of DEPENDS[n] ?? []) {
      if (!all.has(d)) all.add(d);
      walk(d);
    }
  };
  picked.forEach(walk);
  const order = [...all].sort((a, b) => a - b);
  return { order, auto: order.filter((n) => !picked.includes(n)) };
}
