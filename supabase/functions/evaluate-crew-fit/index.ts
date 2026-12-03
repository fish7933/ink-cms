// 선원 상세 화면의 "AI 선원 평가" 탭 — 기본정보/증서/승선경력/고과/상병기록을 종합해 선원을
// 전반적으로 평가하고, 등록된 선박 중 어디에 배치하면 좋을지 추천한다.
// Claude API 키를 브라우저에 두면 그대로 노출되므로, 반드시 이 서버(Edge Function)에서만 호출한다.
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
// 거부될 수 있어 모든 필드를 required로 두고, 모르면 빈 문자열/빈 배열로 채우도록 지시한다.
const CrewFitEvaluationSchema = z.object({
  summary: z.string().describe('이 선원에 대한 종합 평가 — 경력·자격·근무태도·건강 상태를 종합해 3~5문장으로.'),
  strengths: z.array(z.string()).describe('구체적인 강점. 근거가 될 자료가 없으면 빈 배열.'),
  concerns: z.array(z.string()).describe('우려 사항(자격증 만료 임박, 고과 낮은 항목, 상병 이력, 잦은 하선 패턴 등). 없으면 빈 배열.'),
  certificate_status: z.string().describe('자격증 상태 요약(만료되었거나 임박한 증서 수와 이름 등). 증서 정보가 없으면 "증서 정보 없음"이라고 적을 것.'),
  health_status: z.string().describe('건강/상병 이력 요약. 기록이 없으면 "특이 상병 이력 없음"이라고 적을 것.'),
  recommended_rank: z.string().describe('이 선원에게 적합한 직급(현재 직급 유지 포함 가능). 판단하기 어려우면 빈 문자열.'),
  recommended_rank_reason: z.string().describe('recommended_rank 판단 근거 한 줄. recommended_rank가 빈 문자열이면 같이 빈 문자열.'),
  // 아래 넷 중 정확히 하나 — enum 대신 string으로 받아 구조화 출력 제약을 피하고 프롬프트로 강제한다.
  overall_recommendation: z.string().describe('종합 추천도. 다음 중 정확히 하나만 적을 것: "highly_recommend", "recommend", "neutral", "caution"'),
  ship_recommendations: z.array(z.object({
    ship_name: z.string().describe('요청에 포함된 등록 선박 목록의 이름과 정확히 일치해야 함(새로 지어내지 말 것).'),
    fit_score: z.number().describe('0~100 사이의 적합도 점수(높을수록 적합).'),
    reason: z.string().describe('이 선박을 추천하는 구체적인 이유 — 선종/크기/선주사/직급 매칭, 과거 유사 선박 경력 등을 근거로.'),
  })).describe('제공된 등록 선박 목록 중 적합도가 높은 순으로 최대 5척. 적합한 선박이 전혀 없으면 빈 배열(지어내지 말 것).'),
});

interface EvaluateCrewRequest {
  crewInfo?: Record<string, unknown>;
  certificates?: Record<string, unknown>[];
  seaServiceRecords?: Record<string, unknown>[];
  evaluations?: Record<string, unknown>[];
  medicalRecords?: Record<string, unknown>[];
  availableShips?: Record<string, unknown>[];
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

    const prompt = [
      '다음은 한 선원(해기사/부원)의 기초자료입니다. 아래 자료를 종합적으로 검토해 이 선원을 평가하고,',
      '제공된 등록 선박 목록 중 어느 선박에 배치하는 것이 적합할지 추천하세요.',
      '',
      section('기본 정보', [body.crewInfo], '정보 없음'),
      section('자격증/증서', body.certificates, '등록된 증서 없음'),
      section('승선 경력', body.seaServiceRecords, '등록된 승선 경력 없음'),
      section('인사고과', body.evaluations, '등록된 고과 없음'),
      section('상병(부상/질병) 기록', body.medicalRecords, '등록된 상병 기록 없음'),
      section('배치 가능 선박 목록', body.availableShips, '등록된 선박 없음'),
      '',
      '선박 추천 시 반드시 "배치 가능 선박 목록"에 있는 선박 이름만 그대로 사용하세요(목록에 없는',
      '선박을 지어내지 마세요). 이 선원의 과거 승선 경력에 있는 선종·선박 크기와 비슷한 선박,',
      '현재 직급(또는 추천 직급)에 맞는 선박을 우선적으로 고려하세요. 자료가 부족해 판단이',
      '어려운 경우 억지로 추천하지 말고 그 사실을 summary나 concerns에 명시하세요.',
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
              max_tokens: 8000,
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
