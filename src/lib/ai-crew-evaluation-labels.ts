// AI 선원 평가 결과의 enum 값(health_risk_level/overall_recommendation/certificate status)을
// 한글/영문 라벨로 바꾼다 — Word 내보내기와 PDF 출력 페이지가 같은 번역을 쓴다(화면 탭의
// Tailwind 색상 라벨과는 별개 — 저장된 평가의 output_language를 그대로 따른다).
export type BilingualLabel = Record<string, { ko: string; en: string }>;

export const AI_REC_TEXT: BilingualLabel = {
  highly_recommend: { ko: '강력 추천', en: 'Highly Recommended' },
  recommend: { ko: '추천', en: 'Recommended' },
  neutral: { ko: '보통', en: 'Neutral' },
  caution: { ko: '신중 검토 필요', en: 'Caution — Review Needed' },
};

export const HEALTH_RISK_TEXT: BilingualLabel = {
  low: { ko: '낮음', en: 'Low' },
  medium: { ko: '보통', en: 'Medium' },
  high: { ko: '높음', en: 'High' },
};

export const CERT_STATUS_TEXT: BilingualLabel = {
  valid: { ko: '유효', en: 'Valid' },
  expiring_soon: { ko: '만료 임박', en: 'Expiring Soon' },
  expired: { ko: '만료', en: 'Expired' },
  unknown: { ko: '확인 필요', en: 'Unknown' },
};

export function labelOf(map: BilingualLabel, key: string, lang: 'ko' | 'en'): string {
  return map[key]?.[lang] || key;
}
