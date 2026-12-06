// 같음 표시(D 단계 Task 2, 시안 1·3의 .eq, 계획 DR-28). 글자 같은 작은 SVG 하나(Neat Icons에 ＝/≠가 없어 이것만 직접 그림).
// 같음 = 채운 원 + ＝, 다름 = 테두리 원 + ≠, 모름(null) = 테두리 원 + –. 늘 aria-hidden: 뜻은 옆의 글자가 말함(색만으로 나타내지 않음)

/** ＝ / ≠ / – 글자 그림(영수증의 지문 견줌에도 씀) */
export function EqGlyph({ same }: { same: boolean | null }) {
  return (
    <svg className="eq-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {same === null ? <path d="M7 12h10" /> : <path d="M6 9.5h12M6 14.5h12" />}
      {same === false && <path d="M15 5L9 19" />}
    </svg>
  );
}

export function EqMark({ same }: { same: boolean | null }) {
  return (
    <span className="eq" aria-hidden="true" data-same={same === null ? 'unknown' : String(same)}>
      <EqGlyph same={same} />
    </span>
  );
}
