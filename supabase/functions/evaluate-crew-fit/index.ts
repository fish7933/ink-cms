// 선원 상세 화면의 "AI 선원 평가" 탭 — 기본정보/증서/승선경력/고과/상병기록을 종합해 선원을
// 전반적으로 평가하고, 등록된 선박 중 어디에 배치하면 좋을지 추천한다.
// Claude API 키를 브라우저에 두면 그대로 노출되므로, 반드시 이 서버(Edge Function)에서만 호출한다.
//
// 설계 메모(사용자 요청, 2026-12-03):
// - 선원은 나이/BMI/흡연·음주 같은 기본 신체조건과 상병이력이 무엇보다 중요하므로, 이 부분을
//   AI가 대충 뭉뚱그리지 않고 별도 항목으로 철저히 검증하게 한다. 나이/BMI는 LLM이 암산하면
//   틀릴 수 있어 클라이언트에서 미리 계산해 숫자로 넘기고, AI는 "그 숫자를 어떻게 해석할지"만
//   판단한다.
// - 각 항목별 평가를 먼저 보여주고 종합평가(summary)는 마지막에 — summary 필드에도 그 순서를
//   명시해 다른 항목들의 판단을 실제로 반영한 결론이 되게 한다.
// - 자격증은 그리드로 보여주기 위해 문단이 아니라 항목별 배열(certificate_items)로 받는다.
// - 화면 언어(한/영 토글)에 맞춰 AI가 생성하는 문장 자체도 그 언어로 작성되게 한다
//   (라벨만 번역되고 AI 코멘트는 항상 한국어로 나오면 외국인 사용자가 못 알아보므로).
// - 이미 승선 중인 선원을 다른 선박에 즉시 배치하도록 추천하면 안 되므로(사용자 피드백
//   2026-12-03), crewInfo.current_status/current_ship_name을 받아 availability_status/
//   availability_note로 명시적으로 판단하게 한다.
import Anthropic from 'npm:@anthropic-ai/sdk@0.75.0';
import { z } from 'npm:zod@4';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk@0.75.0/helpers/zod';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY')!;
const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// parse-crew-resume에서 확립한 제약과 동일: optional/nullable을 쓰면 Claude 구조화 출력이
// 거부될 수 있어 모든 필드를 required로 두고, 모르면 빈 문자열/빈 배열/0으로 채우도록 지시한다.
const CrewFitEvaluationSchema = z.object({
  // --- 신체/건강 조건(사용자가 가장 중요하다고 명시한 항목) ---
  bmi_assessment: z.string().describe('제공된 나이·BMI 수치를 바탕으로 한 체형 평가(저체중/정상/과체중/비만 등 구체적 구간과 함께, 선원 직무 수행 적합성 관점에서). 키/몸무게 정보가 없으면 "신장·체중 정보 없음"이라고 쓸 것.'),
  smoking_drinking_assessment: z.string().describe('흡연·음주 여부와 그것이 장기 승선 근무(체력·건강 관리)에 미칠 수 있는 영향에 대한 평가.'),
  physical_fitness_summary: z.string().describe('나이·BMI·흡연·음주를 종합한 신체조건 평가 한 문단.'),
  health_history_assessment: z.string().describe('상병(부상/질병) 기록을 근거로 한 건강 리스크 평가. 기록이 없으면 "등록된 상병 이력 없음 — 현재까지 확인된 건강상 문제 없음"이라고 쓸 것(기록 없음을 반드시 긍정적 근거로 명시).'),
  health_risk_level: z.string().describe('신체조건·상병이력을 종합한 건강 리스크 수준. 다음 중 정확히 하나만: "low", "medium", "high"'),
  // --- 자격증(그리드로 보여줄 것이므로 문단이 아니라 항목별 배열) ---
  certificate_overview: z.string().describe('자격증 보유 현황 한 줄 요약(총 건수, 만료/임박 여부 등).'),
  certificate_items: z.array(z.object({
    name: z.string().describe('입력된 증서명 그대로.'),
    status: z.string().describe('다음 중 정확히 하나: "valid"(유효), "expiring_soon"(만료 임박, 대략 6개월 이내), "expired"(만료), "unknown"(만료일 정보 없음/확인 불가)'),
    note: z.string().describe('만료일 또는 참고사항 한 줄. 없으면 빈 문자열.'),
  })).describe('입력된 증서 전부를 하나도 빠짐없이 나열(지어내지 말 것). 입력이 없으면 빈 배열.'),
  // --- 경력/고과 ---
  career_assessment: z.string().describe('승선경력 전반에 대한 평가 — 경력 공백·기간 중복 여부, 선종 경험의 일관성/다양성, 승진 경로 등을 구체적으로.'),
  performance_assessment: z.string().describe('인사고과 기록을 근거로 한 근무태도·역량 평가. 고과 기록이 없으면 "등록된 인사고과 없음 — 근무태도·역량에 대한 객관적 평가 자료 부족"이라고 쓸 것.'),
  // --- 강점/우려 ---
  strengths: z.array(z.string()).describe('위 모든 항목(신체조건/건강/자격증/경력/고과)을 통틀어 구체적인 강점. 근거가 없으면 빈 배열.'),
  concerns: z.array(z.string()).describe('위 모든 항목을 통틀어 우려 사항(신체조건·건강 이슈를 특히 비중 있게 — 흡연/음주, 상병 이력, BMI 이상 등은 누락하지 말 것). 없으면 빈 배열.'),
  // --- 배치 가능 여부(사용자 피드백 2026-12-03) — 이미 승선 중인 선원을 다른 선박에 즉시
  // 배치하도록 추천하면 안 되므로, 이를 명시적인 구조화 필드로 먼저 판단하게 한다. ---
  availability_status: z.string().describe('입력된 기본 정보의 current_status가 "onboard"이면 "onboard", 그 외에는 "available". 정확히 하나만.'),
  availability_note: z.string().describe('availability_status가 "onboard"면 current_ship_name(현재 승선 선박명)을 반드시 언급하며 "현재 {선박명}에 승선 중이라 즉시 다른 선박으로 배치할 수 없으며, 아래 선박 추천은 하선 후 다음 배치를 검토하기 위한 참고용"이라는 취지로 명확히 작성. availability_status가 "available"이면 "현재 승선 중이 아니므로 즉시 배치가 가능합니다"라고 작성.'),
  // --- 종합판단(반드시 위 항목들을 다 작성한 뒤, 그 내용을 반영해서 마지막에 작성) ---
  recommended_rank: z.string().describe('이 선원에게 적합한 직급(현재 직급 유지 포함 가능). 판단하기 어려우면 빈 문자열.'),
  recommended_rank_reason: z.string().describe('recommended_rank 판단 근거 한 줄. recommended_rank가 빈 문자열이면 같이 빈 문자열.'),
  overall_recommendation: z.string().describe('종합 추천도. 다음 중 정확히 하나만: "highly_recommend", "recommend", "neutral", "caution"(신체조건·건강·자격증 등에 실질적 우려가 있으면 neutral/caution을 주저하지 말 것)'),
  ship_recommendations: z.array(z.object({
    ship_name: z.string().describe('요청에 포함된 등록 선박 목록의 이름과 정확히 일치해야 함(새로 지어내지 말 것).'),
    fit_score: z.number().describe('0~100 사이의 적합도 점수(높을수록 적합).'),
    reason: z.string().describe('이 선박을 추천하는 구체적인 이유 — 선종/크기/선주사/직급 매칭, 과거 유사 선박 경력 등을 근거로.'),
  })).describe('제공된 등록 선박 목록 중 적합도가 높은 순으로 최대 5척. 이 선원이 현재 승선 중(availability_status="onboard")이어도 다음 배치 검토용으로 추천을 작성할 수 있으나(배치 자체는 availability_note에서 이미 즉시 불가능하다고 명시했으므로), 적합한 선박이 전혀 없거나 신체/건강 사유로 승선 자체가 부적절하면 빈 배열(지어내지 말 것).'),
  // 스키마의 맨 마지막 필드 — 반드시 이 필드를 채우고 응답을 끝낼 것(빈 문자열 금지).
  summary: z.string().describe('절대로 빈 문자열로 두지 말 것. 위에서 작성한 신체조건·건강이력·자격증·경력·고과·선박추천을 전부 반영한 최종 종합 결론을 3~5개의 완전한 문장으로 작성하세요.'),
});

interface EvaluateCrewRequest {
  crewInfo?: Record<string, unknown>;
  certificates?: Record<string, unknown>[];
  seaServiceRecords?: Record<string, unknown>[];
  evaluations?: Record<string, unknown>[];
  medicalRecords?: Record<string, unknown>[];
  availableShips?: Record<string, unknown>[];
  outputLanguage?: 'ko' | 'en';
}

function section(title: string, rows: Record<string, unknown>[] | undefined, emptyLabel: string): string {
  if (!rows || rows.length === 0) return `## ${title}\n${emptyLabel}`;
  return `## ${title}\n${rows.map((r, i) => `${i + 1}. ${JSON.stringify(r)}`).join('\n')}`;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    const body = await req.json() as EvaluateCrewRequest;
    if (!body.crewInfo) {
      return new Response(JSON.stringify({ error: 'crewInfo가 필요합니다' }), { status: 400, headers: CORS_HEADERS });
    }
    const lang = body.outputLanguage === 'en' ? 'en' : 'ko';

    const prompt = [
      '다음은 한 선원(해기사/부원)의 기초자료입니다. 아래 자료를 항목별로 철저히 검토해 이 선원을 평가하고,',
      '제공된 등록 선박 목록 중 어느 선박에 배치하는 것이 적합할지 추천하세요.',
      '',
      '선원 평가에서는 무엇보다 나이·BMI·흡연/음주 같은 기본적인 신체조건과 상병(부상/질병) 이력이',
      '중요합니다 — 이 부분을 가볍게 넘기지 말고, 제공된 수치(나이/BMI는 이미 계산되어 있음)와',
      '상병 기록을 근거로 구체적이고 엄격하게 검증하세요. 이런 신체/건강 요인에 실질적인 문제가',
      '있다면 strengths/concerns와 overall_recommendation, summary에 반드시 반영하세요(좋게만 포장하지',
      '말 것). 반대로 특이사항이 없다면 그 사실 자체를(상병 이력 없음 등) 긍정적 근거로 명시하세요.',
      '',
      '중요: 기본 정보의 current_status가 "onboard"이면 이 선원은 지금 current_ship_name 선박에',
      '승선하여 근무 중입니다 — 다른 선박으로 즉시 재배치할 수 있는 상태가 아닙니다. 이 경우',
      'availability_status를 "onboard"로, availability_note에는 현재 승선 중인 선박명과 함께',
      '즉시 배치가 불가능하다는 점, 그리고 ship_recommendations는 "하선 후 다음 배치를 위한',
      '참고용"임을 명확히 밝히세요. current_status가 그 외의 값이면 availability_status는',
      '"available"로 두세요.',
      '',
      section('기본 정보 (나이/BMI는 이미 계산된 값)', [body.crewInfo], '정보 없음'),
      section('자격증/증서', body.certificates, '등록된 증서 없음'),
      section('승선 경력', body.seaServiceRecords, '등록된 승선 경력 없음'),
      section('인사고과', body.evaluations, '등록된 고과 없음'),
      section('상병(부상/질병) 기록', body.medicalRecords, '등록된 상병 기록 없음'),
      section('배치 가능 선박 목록', body.availableShips, '등록된 선박 없음'),
      '',
      '선박 추천 시 반드시 "배치 가능 선박 목록"에 있는 선박 이름만 그대로 사용하세요(목록에 없는',
      '선박을 지어내지 마세요). 이 선원의 과거 승선 경력에 있는 선종·선박 크기와 비슷한 선박,',
      '현재 직급(또는 추천 직급)에 맞는 선박을 우선적으로 고려하세요.',
      '',
      '중요: 각 평가 항목(신체조건/건강이력/자격증/경력/고과)을 먼저 독립적으로 판단한 뒤,',
      'summary(종합평가) 필드는 그 판단들을 실제로 종합한 최종 결론으로 가장 마지막에 작성하세요.',
      'summary는 스키마의 맨 마지막 필드입니다 — 절대로 빈 문자열로 남기지 말고 반드시 3~5개의',
      '완전한 문장으로 채운 뒤 응답을 끝내세요.',
      '',
      '서식: 빠르게 훑어봐도 핵심이 눈에 띄도록, 모든 자유서술 문구(assessment/summary/',
      'strengths/concerns/reason 등) 안에서 특히 중요한 부분(위험 신호, 구체적 수치, 결론에',
      '해당하는 핵심 문구 등)은 마크다운 굵게 표시 **이렇게** 로 감싸서 강조하세요. 문장 전체를',
      '굵게 하지 말고 꼭 필요한 핵심 단어·구절만 선택적으로 강조할 것.',
      '',
      lang === 'en'
        ? 'IMPORTANT: Write every free-text field (assessments, summary, strengths, concerns, reasons, certificate notes, availability_note) in English, so a non-Korean reader can understand it. Keep proper nouns (ship names, certificate names, person/company names) as given. Only overall_recommendation, health_risk_level, availability_status, and certificate status values stay as the exact English tokens specified in the schema.'
        : '모든 자유서술 필드(평가 문구, 종합평가, 강점, 우려사항, 추천 이유, 증서 비고 등)는 반드시 한국어로 작성하세요.',
    ].join('\n');

    const encoder = new TextEncoder();
    const streamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        // Opus가 생각하는 동안 Edge Function의 idle timeout에 걸리지 않도록 parse-crew-resume과
        // 동일하게 주기적으로 빈 바이트를 흘려 커넥션을 유지한다.
        const keepAlive = setInterval(() => {
          try { controller.enqueue(encoder.encode('\n')); } catch { /* 이미 닫힌 컨트롤러 */ }
        }, 10000);

        (async () => {
          try {
            const stream = client.messages.stream({
              model: 'claude-opus-5-5',
              max_tokens: 12000,
              thinking: { type: 'adaptive' },
              messages: [{ role: 'user', content: prompt }],
              output_config: { format: zodOutputFormat(CrewFitEvaluationSchema) },
            });
            for await (const _event of stream) {
              // 이벤트 자체는 쓰지 않음 — 업스트림에서도 활동이 있을 때마다 커넥션이 살아있게 함.
            }
            const message = await stream.finalMessage();

            const textBlock = message.content.find(b => b.type === 'text');
            if (!textBlock || textBlock.type !== 'text') {
              controller.enqueue(encoder.encode(JSON.stringify({ error: '평가 결과를 해석하지 못했습니다', stop_reason: message.stop_reason })));
              return;
            }

            try {
              const parsed = CrewFitEvaluationSchema.parse(JSON.parse(textBlock.text));
              controller.enqueue(encoder.encode(JSON.stringify({ data: parsed })));
            } catch (e) {
              controller.enqueue(encoder.encode(JSON.stringify({ error: `구조화된 출력 파싱 실패: ${String(e)}` })));
            }
          } catch (e) {
            console.error(e);
            controller.enqueue(encoder.encode(JSON.stringify({ error: String(e) })));
          } finally {
            clearInterval(keepAlive);
            controller.close();
          }
        })();
      },
    });

    return new Response(streamBody, { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: CORS_HEADERS });
  }
});
