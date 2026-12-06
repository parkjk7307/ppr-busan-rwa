// 단추(D 단계 Task 1, 시안의 .btn). 누르면 0.96배 140ms + 진한 바탕, 꺼지면 회색 바탕(누름 없음), hover는 마우스 화면에서만(styles/ui.css).
// ref는 React 19의 보통 속성으로 <button>까지 감(시트를 여는 단추가 초점을 돌려받음, D Task 4).
// 같은 모양의 링크는 buttonClass(variant, size, block)를 <Link className>에 씀
import type { ComponentPropsWithRef } from 'react';

export type ButtonVariant = 'primary' | 'soft' | 'line' | 'quiet';
export type ButtonSize = 'md' | 'sm';

/** 단추 모양의 class: `btn btn-<variant> [btn-sm] [btn-block]` */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', block = false): string {
  return ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : null, block ? 'btn-block' : null].filter(Boolean).join(' ');
}

export function Button({ variant = 'primary', size = 'md', block = false, className, type = 'button', ...rest }: ComponentPropsWithRef<'button'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
}) {
  const cls = className ? `${buttonClass(variant, size, block)} ${className}` : buttonClass(variant, size, block);
  return <button type={type} className={cls} {...rest} />;
}
