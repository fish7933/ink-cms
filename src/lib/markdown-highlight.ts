// AI 평가 문구 안의 마크다운 굵게(**텍스트**) 표시를 공통으로 분리한다 — 화면(React), 인쇄
// 페이지, Word 내보내기가 전부 같은 방식으로 하이라이트를 인식하도록 한곳에서 관리한다.
export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

export function splitHighlightedText(text: string): HighlightSegment[] {
  if (!text) return [];
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .filter(part => part !== '')
    .map(part =>
      part.startsWith('**') && part.endsWith('**')
        ? { text: part.slice(2, -2), highlighted: true }
        : { text: part, highlighted: false }
    );
}
