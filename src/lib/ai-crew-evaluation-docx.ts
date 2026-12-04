// "AI 선원 평가" 결과를 편집 가능한 Word 문서(.docx)로 내보낸다(사용자 요청 2026-12-03).
// 서버 없이 클라이언트에서 바로 생성 — docx 라이브러리로 .docx XML을 직접 만든다.
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } from 'docx';
import { splitHighlightedText } from '@/lib/markdown-highlight';
import { AI_REC_TEXT, HEALTH_RISK_TEXT, CERT_STATUS_TEXT, labelOf as labelOfShared } from '@/lib/ai-crew-evaluation-labels';
import type { CrewFitEvaluation } from '@/services/crew-ai-evaluation.service';

export interface AiCrewEvaluationDocxPayload {
  crewName: string;
  crewNameEnglish?: string;
  evaluatedAt: string;
  evaluatedByName?: string;
  outputLanguage: 'ko' | 'en';
  result: CrewFitEvaluation;
}

// **텍스트** 하이라이트를 Word의 노란 음영 + 굵게로 변환.
function highlightedRuns(text: string): TextRun[] {
  const segments = splitHighlightedText(text);
  if (segments.length === 0) return [new TextRun({ text: '-', italics: true })];
  return segments.map(seg => new TextRun({
    text: seg.text,
    bold: seg.highlighted,
    highlight: seg.highlighted ? 'yellow' : undefined,
  }));
}

function bodyParagraph(text: string): Paragraph {
  return new Paragraph({ children: highlightedRuns(text), spacing: { after: 160 } });
}

function sectionHeading(text: string): Paragraph {
  return new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 120 } });
}

function bulletList(items: string[]): Paragraph[] {
  if (items.length === 0) return [new Paragraph({ text: '-', spacing: { after: 80 } })];
  return items.map(item => new Paragraph({ children: highlightedRuns(item), bullet: { level: 0 }, spacing: { after: 60 } }));
}

function headerCell(text: string): TableCell {
  return new TableCell({
    width: { size: 25, type: WidthType.PERCENTAGE },
    children: [new Paragraph({ children: [new TextRun({ text, bold: true })] })],
  });
}

function bodyCell(text: string, width: number): TableCell {
  return new TableCell({
    width: { size: width, type: WidthType.PERCENTAGE },
    children: [new Paragraph({ text: text || '-' })],
  });
}

export async function generateAiCrewEvaluationDocx(payload: AiCrewEvaluationDocxPayload): Promise<Blob> {
  const { crewName, crewNameEnglish, evaluatedAt, evaluatedByName, outputLanguage: lang, result } = payload;
  const t = (ko: string, en: string) => (lang === 'en' ? en : ko);
  const labelOf = (map: typeof AI_REC_TEXT, key: string) => labelOfShared(map, key, lang);

  const title = t('AI 선원 평가', 'AI Crew Evaluation');
  const evaluatedDate = new Date(evaluatedAt).toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR');

  const certTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          headerCell(t('증서명', 'Certificate')),
          headerCell(t('상태', 'Status')),
          headerCell(t('비고', 'Note')),
        ],
      }),
      ...result.certificate_items.map(c => new TableRow({
        children: [
          bodyCell(c.name, 40),
          bodyCell(labelOf(CERT_STATUS_TEXT, c.status), 20),
          bodyCell(c.note, 40),
        ],
      })),
    ],
  });

  const shipTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          headerCell(t('선박명', 'Ship')),
          headerCell(t('적합도', 'Fit Score')),
          headerCell(t('이유', 'Reason')),
        ],
      }),
      ...result.ship_recommendations.map(s => new TableRow({
        children: [
          bodyCell(s.ship_name, 25),
          bodyCell(`${s.fit_score}`, 15),
          bodyCell(s.reason, 60),
        ],
      })),
    ],
  });

  const doc = new Document({
    sections: [{
      properties: {},
      children: [
        new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
        new Paragraph({
          spacing: { after: 240 },
          children: [new TextRun({
            text: `${crewName}${crewNameEnglish ? ` (${crewNameEnglish})` : ''} · ${t('평가일시', 'Evaluated at')}: ${evaluatedDate}${evaluatedByName ? ` · ${t('평가자', 'Evaluator')}: ${evaluatedByName}` : ''}`,
            color: '666666',
            size: 20,
          })],
        }),

        // 이미 승선 중인 선원을 다른 선박에 즉시 배치 가능한 것처럼 보이면 안 되므로(사용자
        // 피드백 2026-12-03), 눈에 띄게 맨 위에 둔다.
        ...(result.availability_status === 'onboard' ? [
          new Paragraph({
            spacing: { after: 200 },
            children: [new TextRun({ text: t('현재 승선 중 — 즉시 배치 불가', 'Currently Onboard — Not Immediately Available'), bold: true, color: '92400E' })],
          }),
          new Paragraph({ spacing: { after: 200 }, children: highlightedRuns(result.availability_note) }),
        ] : []),

        sectionHeading(t('신체/건강 조건', 'Physical / Health Condition')),
        new Paragraph({
          spacing: { after: 160 },
          children: [new TextRun({ text: `${t('건강 리스크', 'Health Risk')}: ${labelOf(HEALTH_RISK_TEXT, result.health_risk_level)}`, bold: true })],
        }),
        bodyParagraph(result.bmi_assessment),
        bodyParagraph(result.smoking_drinking_assessment),
        bodyParagraph(result.physical_fitness_summary),
        bodyParagraph(result.health_history_assessment),

        sectionHeading(t('자격증 상태', 'Certificate Status')),
        bodyParagraph(result.certificate_overview),
        certTable,

        sectionHeading(t('승선경력 평가', 'Sea Service Assessment')),
        bodyParagraph(result.career_assessment),

        sectionHeading(t('고과 기반 평가', 'Performance Assessment')),
        bodyParagraph(result.performance_assessment),

        sectionHeading(t('강점', 'Strengths')),
        ...bulletList(result.strengths),

        sectionHeading(t('우려 사항', 'Concerns')),
        ...bulletList(result.concerns),

        sectionHeading(t('종합 평가', 'Overall Assessment')),
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: `${t('종합 추천', 'Overall Recommendation')}: ${labelOf(AI_REC_TEXT, result.overall_recommendation)}`, bold: true })],
        }),
        bodyParagraph(result.summary),
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: `${t('추천 직급', 'Recommended Rank')}: ${result.recommended_rank || '-'}`, bold: true })],
        }),
        bodyParagraph(result.recommended_rank_reason),

        sectionHeading(t('추천 배치 선박', 'Recommended Ships')),
        shipTable,
      ],
    }],
  });

  return Packer.toBlob(doc);
}

export function aiCrewEvaluationDocxFileName(crewName: string, evaluatedAt: string): string {
  const date = new Date(evaluatedAt).toISOString().slice(0, 10);
  return `${crewName}_AI선원평가_${date}.docx`;
}
