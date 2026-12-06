// 글 틀의 "{name}" 자리에 요소를 넣음(D Task 2의 기간 띠에서 옮김, D Task 4가 함께 씀). 숫자·사용자 글을 요소로 감싸 e2e가 읽거나
// 화면 글자 검사에서 뺄 수 있게(data-user-text). 없는 이름의 자리는 글자 그대로 둠(t와 같음)
import { Fragment, type ReactNode } from 'react';

export function fill(template: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return template.split(/(\{[A-Za-z][A-Za-z0-9]*\})/g).map((part, i) => {
    const m = /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(part);
    return <Fragment key={i}>{m && Object.hasOwn(nodes, m[1]!) ? nodes[m[1]!] : part}</Fragment>;
  });
}
