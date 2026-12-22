import { useRef } from 'react';

// CrewSalaryDetailSheetView(관리비 청구서 "급여&수당" 탭)에서 쓰던 고정열+휠스크롤 로직을
// 템플릿 엔진의 모든 row_table 섹션이 재사용할 수 있게 뽑아낸 것 — no-scrollbar로 숨겨둔
// 가로 스크롤바 대신 세로 휠 입력을 가로 스크롤로 바꿔준다.
export function useWheelToHorizontalScroll<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const handleWheel = (e: React.WheelEvent<T>) => {
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  };
  return { ref, handleWheel };
}

export function computeFrozenLefts(widths: number[]): number[] {
  const lefts: number[] = [];
  let acc = 0;
  for (const w of widths) { lefts.push(acc); acc += w; }
  return lefts;
}

export function frozenCellStyle(index: number, lefts: number[], widths: number[]): React.CSSProperties {
  return { position: 'sticky', left: lefts[index], width: widths[index], minWidth: widths[index], zIndex: 10 };
}

export const frozenEdgeClass = 'shadow-[2px_0_3px_-1px_rgba(0,0,0,0.2)]';
