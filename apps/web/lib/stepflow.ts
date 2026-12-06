/**
 * 단계 흐름의 순수 계산(D 단계 Task 2, 설계서 10.3, 계획 DR-02). 화면은 단계 목록을 `activeSteps`로 고르고
 * (조건이 거짓인 단계는 뺌, 예: 원본이 없으면 꾸러미 단계 없음), 다음·앞 단계와 진행을 여기서 셈.
 * 없는 단계 이름은 RangeError: 조용히 첫 단계로 돌아가지 않게.
 */
export type StepDef = { id: string; when?: boolean };

export function activeSteps(defs: StepDef[]): string[] {
  return defs.filter((d) => d.when !== false).map((d) => d.id);
}

function at(steps: string[], id: string): number {
  const i = steps.indexOf(id);
  if (i < 0) throw new RangeError(`단계 흐름: 없는 단계 ${id} (${steps.join(', ')})`);
  return i;
}

export function nextId(steps: string[], id: string): string | null {
  const i = at(steps, id);
  return i + 1 < steps.length ? steps[i + 1]! : null;
}

export function prevId(steps: string[], id: string): string | null {
  const i = at(steps, id);
  return i > 0 ? steps[i - 1]! : null;
}

export function progress(steps: string[], id: string): { n: number; of: number } {
  return { n: at(steps, id) + 1, of: steps.length };
}
