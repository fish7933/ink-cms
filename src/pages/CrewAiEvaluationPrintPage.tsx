import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { getCurrentUser } from '@/lib/store';
import { getCompanyInfo, type CompanyInfo } from '@/services/company-info.service';
import { getCrewAiEvaluationFull, type CrewAiEvaluationFull } from '@/services/crew-ai-evaluation.service';
import { generateAiCrewEvaluationDocx, aiCrewEvaluationDocxFileName } from '@/lib/ai-crew-evaluation-docx';
import { downloadBlob } from '@/lib/download-blob';
import { splitHighlightedText } from '@/lib/markdown-highlight';
import { AI_REC_TEXT, HEALTH_RISK_TEXT, CERT_STATUS_TEXT, labelOf } from '@/lib/ai-crew-evaluation-labels';

// 사이드바/헤더/탭바 없이 순수 평가 결과만 렌더링되는 독립 인쇄 페이지(App.tsx 최상위 라우트,
// Layout 우회) — 같은 결과로 "인쇄/PDF 저장"과 "Word로 다운로드"를 둘 다 제공한다
// (사용자 요청 2026-12-03).
function Highlighted({ text }: { text: string }) {
  const segments = splitHighlightedText(text);
  if (segments.length === 0) return <span style={{ color: '#999' }}>-</span>;
  return (
    <>
      {segments.map((seg, i) =>
        seg.highlighted ? (
          <mark key={i} style={{ background: '#fef3c7', color: '#92400e', fontWeight: 600, padding: '0 2px', borderRadius: 2 }}>{seg.text}</mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}

const BADGE_COLORS: Record<string, { bg: string; fg: string }> = {
  highly_recommend: { bg: '#dcfce7', fg: '#15803d' },
  recommend: { bg: '#dbeafe', fg: '#1d4ed8' },
  neutral: { bg: '#f3f4f6', fg: '#374151' },
  caution: { bg: '#fef3c7', fg: '#92400e' },
  low: { bg: '#dcfce7', fg: '#15803d' },
  medium: { bg: '#fef3c7', fg: '#92400e' },
  high: { bg: '#fee2e2', fg: '#b91c1c' },
  valid: { bg: '#dcfce7', fg: '#15803d' },
  expiring_soon: { bg: '#fef3c7', fg: '#92400e' },
  expired: { bg: '#fee2e2', fg: '#b91c1c' },
  unknown: { bg: '#f3f4f6', fg: '#374151' },
};

function Badge({ text, colorKey }: { text: string; colorKey: string }) {
  const c = BADGE_COLORS[colorKey] || BADGE_COLORS.unknown;
  return (
    <span style={{ display: 'inline-block', background: c.bg, color: c.fg, fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 10 }}>
      {text}
    </span>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 style={{ fontSize: 13.5, fontWeight: 700, color: '#1f2937', margin: '18px 0 8px', borderBottom: '2px solid #e5e7eb', paddingBottom: 4 }}>{children}</h2>;
}

export default function CrewAiEvaluationPrintPage() {
  const { id } = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [data, setData] = useState<CrewAiEvaluationFull | null>(null);
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [downloadingDocx, setDownloadingDocx] = useState(false);

  useEffect(() => {
    const load = async () => {
      if (!id) return;
      const user = await getCurrentUser();
      if (!user) { setUnauthorized(true); setLoading(false); return; }
      const [full, companyInfo] = await Promise.all([
        getCrewAiEvaluationFull(id),
        getCompanyInfo().catch(() => null),
      ]);
      if (!full) { setNotFound(true); setLoading(false); return; }
      setData(full);
      setCompany(companyInfo);
      setLoading(false);
      document.title = aiCrewEvaluationDocxFileName(full.crew_name, full.created_at).replace(/\.docx$/, '');
    };
    load();
  }, [id]);

  const handleDownloadDocx = async () => {
    if (!data) return;
    setDownloadingDocx(true);
    try {
      const blob = await generateAiCrewEvaluationDocx({
        crewName: data.crew_name,
        crewNameEnglish: data.crew_name_english,
        evaluatedAt: data.created_at,
        evaluatedByName: data.created_by_name,
        outputLanguage: data.output_language === 'en' ? 'en' : 'ko',
        result: data.result,
      });
      downloadBlob(blob, aiCrewEvaluationDocxFileName(data.crew_name, data.created_at));
    } finally {
      setDownloadingDocx(false);
    }
  };

  if (loading) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Loading...</div>;
  if (unauthorized) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Login required.</div>;
  if (notFound || !data) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Evaluation not found.</div>;

  const lang = data.output_language === 'en' ? 'en' : 'ko';
  const t = (ko: string, en: string) => (lang === 'en' ? en : ko);
  const { result } = data;
  const evaluatedDate = new Date(data.created_at).toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR');

  return (
    <div className="print-page-wrapper" style={{ padding: '28px 36px 48px' }}>
      <style>{`
        @media print {
          .print-actions { display: none !important; }
          .print-page-wrapper { padding: 0 !important; }
          body { margin: 0; }
          @page { size: A4 portrait; margin: 9mm 11mm; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="print-actions" style={{ marginBottom: 20, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button
          onClick={handleDownloadDocx}
          disabled={downloadingDocx}
          style={{ padding: '7px 14px', background: '#fff', color: '#333', border: '1px solid #999', borderRadius: 4, fontSize: 12.5, cursor: 'pointer' }}
        >
          {downloadingDocx ? t('Word 생성 중...', 'Generating Word...') : t('Word로 다운로드', 'Download as Word')}
        </button>
        <button
          onClick={() => window.print()}
          style={{ padding: '7px 14px', background: '#fff', color: '#333', border: '1px solid #999', borderRadius: 4, fontSize: 12.5, cursor: 'pointer' }}
        >
          {t('인쇄 / PDF로 저장', 'Print / Save PDF')}
        </button>
      </div>

      <div style={{ maxWidth: 760, margin: '0 auto', fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#222', fontSize: 12.5, lineHeight: 1.55 }}>
        {company && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            {company.logo_url && <img src={company.logo_url} alt="" style={{ height: 28 }} />}
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: '#333' }}>{company.name}</div>
            </div>
          </div>
        )}

        <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>{t('AI 선원 평가', 'AI Crew Evaluation')}</h1>
        <div style={{ fontSize: 11.5, color: '#666', marginTop: 4, marginBottom: 10 }}>
          {data.crew_name}{data.crew_name_english ? ` (${data.crew_name_english})` : ''}
          {' · '}{t('평가일시', 'Evaluated at')}: {evaluatedDate}
          {data.created_by_name && ` · ${t('평가자', 'Evaluator')}: ${data.created_by_name}`}
        </div>

        {result.availability_status === 'onboard' && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: '#fef3c7', border: '1px solid #fde68a', borderRadius: 6, padding: 10, marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 700, color: '#92400e' }}>{t('현재 승선 중 — 즉시 배치 불가', 'Currently Onboard — Not Immediately Available')}</div>
              <div style={{ color: '#92400e', marginTop: 2 }}><Highlighted text={result.availability_note} /></div>
            </div>
          </div>
        )}

        <SectionTitle>{t('신체/건강 조건', 'Physical / Health Condition')}</SectionTitle>
        <div style={{ marginBottom: 6 }}>
          <Badge text={`${t('건강 리스크', 'Health Risk')}: ${labelOf(HEALTH_RISK_TEXT, result.health_risk_level, lang)}`} colorKey={result.health_risk_level} />
        </div>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.bmi_assessment} /></p>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.smoking_drinking_assessment} /></p>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.physical_fitness_summary} /></p>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.health_history_assessment} /></p>

        <SectionTitle>{t('자격증 상태', 'Certificate Status')}</SectionTitle>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.certificate_overview} /></p>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, marginTop: 6 }}>
          <thead>
            <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
              <th style={{ textAlign: 'left', padding: '5px 6px' }}>{t('증서명', 'Certificate')}</th>
              <th style={{ textAlign: 'left', padding: '5px 6px', width: 90 }}>{t('상태', 'Status')}</th>
              <th style={{ textAlign: 'left', padding: '5px 6px' }}>{t('비고', 'Note')}</th>
            </tr>
          </thead>
          <tbody>
            {result.certificate_items.map((c, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #f3f4f6' }}>
                <td style={{ padding: '5px 6px' }}>{c.name}</td>
                <td style={{ padding: '5px 6px' }}><Badge text={labelOf(CERT_STATUS_TEXT, c.status, lang)} colorKey={c.status} /></td>
                <td style={{ padding: '5px 6px', color: '#555' }}>{c.note || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <SectionTitle>{t('승선경력 평가', 'Sea Service Assessment')}</SectionTitle>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.career_assessment} /></p>

        <SectionTitle>{t('고과 기반 평가', 'Performance Assessment')}</SectionTitle>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.performance_assessment} /></p>

        <SectionTitle>{t('강점', 'Strengths')}</SectionTitle>
        <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
          {result.strengths.length === 0 ? <li style={{ color: '#999' }}>-</li> : result.strengths.map((s, i) => <li key={i} style={{ margin: '3px 0' }}><Highlighted text={s} /></li>)}
        </ul>

        <SectionTitle>{t('우려 사항', 'Concerns')}</SectionTitle>
        <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
          {result.concerns.length === 0 ? <li style={{ color: '#999' }}>-</li> : result.concerns.map((c, i) => <li key={i} style={{ margin: '3px 0' }}><Highlighted text={c} /></li>)}
        </ul>

        <SectionTitle>{t('종합 평가', 'Overall Assessment')}</SectionTitle>
        <div style={{ marginBottom: 6 }}>
          <Badge text={labelOf(AI_REC_TEXT, result.overall_recommendation, lang)} colorKey={result.overall_recommendation} />
        </div>
        <p style={{ margin: '6px 0' }}><Highlighted text={result.summary} /></p>
        <p style={{ margin: '10px 0 2px', fontWeight: 600 }}>{t('추천 직급', 'Recommended Rank')}: {result.recommended_rank || '-'}</p>
        <p style={{ margin: '2px 0' }}><Highlighted text={result.recommended_rank_reason} /></p>

        <SectionTitle>{t('추천 배치 선박', 'Recommended Ships')}</SectionTitle>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, marginTop: 6 }}>
          <thead>
            <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
              <th style={{ textAlign: 'left', padding: '5px 6px' }}>{t('선박명', 'Ship')}</th>
              <th style={{ textAlign: 'left', padding: '5px 6px', width: 70 }}>{t('적합도', 'Fit Score')}</th>
              <th style={{ textAlign: 'left', padding: '5px 6px' }}>{t('이유', 'Reason')}</th>
            </tr>
          </thead>
          <tbody>
            {result.ship_recommendations.map((s, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #f3f4f6' }}>
                <td style={{ padding: '5px 6px' }}>{s.ship_name}</td>
                <td style={{ padding: '5px 6px' }}>{s.fit_score}</td>
                <td style={{ padding: '5px 6px', color: '#555' }}>{s.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ textAlign: 'center', marginTop: 20, fontSize: 10, color: '#999' }}>
          {company?.name || ''}
        </div>
      </div>
    </div>
  );
}
