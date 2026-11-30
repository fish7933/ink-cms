// 선박명으로 웹(Equasis/MarineTraffic/VesselFinder 등 공개 선박정보)을 검색해 선박 등록
// 기초자료를 자동으로 채워주는 Edge Function. 두 단계로 나뉜다:
//  - action: 'search' — 선박명만으로 후보 목록을 찾는다(동명 선박이 많아 IMO번호 등으로
//    구분할 수 있게 여러 개를 보여준 뒤 사람이 실제 선박을 고르게 한다).
//  - action: 'detail' — 사람이 고른 후보(주로 IMO번호 기준)의 상세 제원을 깊이 조사해
//    선박 등록 화면(ShipDialog) 필드에 맞춘 구조화 데이터로 돌려준다.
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
// "too many optional parameters" 또는 "Schema is too complex"로 거부될 수 있어, 모든 필드를
// required로 두고 모르는 값은 문자열은 빈 문자열("")·숫자는 0으로 채우도록 프롬프트로 지시한다.
const SearchCandidateSchema = z.object({
  name: z.string().describe('실제 등록명(선박 등록부/AIS 상 공식 선명)'),
  imo_number: z.string().describe('IMO 번호(7자리 숫자). 동명 선박을 구분하는 핵심 식별자이므로 반드시 찾아볼 것 — 못 찾으면 빈 문자열'),
  flag: z.string().describe('선적국(나라 이름, 예: "Panama", "Republic of Korea")'),
  ship_type: z.string().describe('선종(원문 그대로, 예: "Chemical/Oil Tanker")'),
  built_year: z.number().describe('건조년도, 모르면 0'),
  gross_tonnage: z.number().describe('총톤수(GT), 모르면 0'),
  dwt: z.number().describe('재화중량톤수(DWT), 모르면 0'),
  owner_or_manager: z.string().describe('실제 선주사 또는 선박관리사 이름(공개 등록정보 기준), 모르면 빈 문자열'),
  source_note: z.string().describe('이 정보의 출처를 한 줄로(예: "Equasis", "MarineTraffic")'),
});
const SearchResultSchema = z.object({
  candidates: z.array(SearchCandidateSchema).describe('동명이나 유사한 이름의 선박이 여러 척일 수 있으므로, 확실히 다른 선박이라고 판단되는 것들을 최대 8개까지 나열. 검색 결과가 사실상 한 척뿐이면 1개만.'),
});

const ShipDetailSchema = z.object({
  name: z.string(),
  imo_number: z.string(),
  call_sign: z.string(),
  mmsi: z.string(),
  flag: z.string().describe('선적국 원문(나라 이름)'),
  // 요청 본문의 shipFlagCatalog(코드 목록) 중 위 flag와 같은 나라라고 확신하는 코드 그대로(복사),
  // 확신이 없으면 빈 문자열.
  matched_flag_code: z.string(),
  ship_type: z.string().describe('선종 원문(예: "Chemical/Oil Tanker")'),
  // 요청 본문의 shipTypeCatalog 중 이 선박의 선종과 같다고 확신하는 이름 그대로(복사),
  // 확신이 없으면 빈 문자열.
  matched_ship_type: z.string(),
  gross_tonnage: z.number(),
  dwt: z.number(),
  built_year: z.number(),
  builder: z.string().describe('건조사(조선사 그룹명, 예: "Hyundai Heavy Industries")'),
  shipyard: z.string().describe('실제 건조한 조선소(예: "Ulsan Shipyard")'),
  classification_society: z.string().describe('선급(예: "Korean Register", "Lloyd\'s Register")'),
  port_of_registry: z.string(),
  engine_type: z.string(),
  engine_power: z.number().describe('엔진 출력(kW), 모르면 0'),
  speed_max: z.number().describe('최대 속력(knots), 모르면 0'),
  speed_service: z.number().describe('항해 속력(knots), 모르면 0'),
  length_overall: z.number().describe('전장(m), 모르면 0'),
  breadth: z.number().describe('선폭(m), 모르면 0'),
  depth: z.number().describe('형심(m), 모르면 0'),
  draft: z.number().describe('흘수(m), 모르면 0'),
  crew_capacity: z.number().describe('선원 정원, 모르면 0'),
  real_world_owner_or_manager: z.string().describe('공개 등록정보 기준 실제 선주사/선박관리사 이름 — 우리 시스템의 선주사 목록과 자동으로 매칭하지 않음(참고용). 모르면 빈 문자열.'),
  notes_for_reviewer: z.array(z.string()).describe('검색 결과가 애매했거나 출처마다 값이 달랐던 점 등 사람이 확인해야 할 메모. 한 항목 = 한 줄.'),
});

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    const body = await req.json() as {
      action?: 'search' | 'detail';
      shipName?: string;
      imoNumber?: string;
      shipTypeCatalog?: string[];
      shipFlagCatalog?: { code: string; name: string }[];
    };
    const { action, shipName } = body;
    if (!action || !shipName?.trim()) {
      return new Response(JSON.stringify({ error: 'action, shipName이 필요합니다' }), { status: 400, headers: CORS_HEADERS });
    }

    const schema = action === 'search' ? SearchResultSchema : ShipDetailSchema;

    const instruction = action === 'search'
      ? [
          `선박명 "${shipName}"으로 공개 선박정보(Equasis, MarineTraffic, VesselFinder, IMO GISIS 등)를 웹에서 검색하세요.`,
          '이름이 같거나 비슷한 선박이 여러 척 있을 수 있으니, 서로 다른 선박이라고 확신되는 것들을 IMO 번호로 구분해 후보 목록으로 정리하세요.',
          'IMO 번호를 반드시 찾아보되, 끝내 못 찾으면 빈 문자열로 두세요. 추측하지 말고 실제 검색된 내용만 반영하세요.',
        ].join(' ')
      : [
          `선박 "${shipName}"${body.imoNumber ? ` (IMO ${body.imoNumber})` : ''}에 대해 공개 선박정보(Equasis, MarineTraffic, VesselFinder, IMO GISIS, 조선소 보도자료 등)를 웹에서 깊이 검색해`,
          'IMO번호/호출부호/MMSI/선적국/선종/총톤수/DWT/건조년도/건조사/조선소/선급/선적항/엔진 종류·출력/속력/전장·선폭·형심·흘수/선원 정원을 최대한 정확히 찾으세요.',
          '찾지 못한 항목은 추측하지 말고 문자열은 빈 문자열("")로, 숫자는 0으로 두세요. 출처마다 값이 다르면 가장 신뢰도 높은 출처(Equasis, 선급 공식 자료 우선)를 따르고, 그 사실을 notes_for_reviewer에 남기세요.',
          body.shipTypeCatalog && body.shipTypeCatalog.length > 0
            ? `아래는 우리 시스템에 등록된 선종 목록입니다: ${body.shipTypeCatalog.join(' | ')}\n` +
              '검색된 선종이 이 목록 중 하나와 분명히 같다고 확신되면 matched_ship_type에 그 이름을 토씨 하나 틀리지 않고 그대로 적으세요. 확신이 서지 않으면 빈 문자열로 두세요.'
            : '',
          body.shipFlagCatalog && body.shipFlagCatalog.length > 0
            ? `아래는 우리 시스템의 선적국 코드 목록입니다: ${body.shipFlagCatalog.map(f => `${f.code}: ${f.name}`).join(' | ')}\n` +
              '검색된 선적국이 이 목록 중 하나와 같은 나라라고 확신되면 matched_flag_code에 그 코드를 그대로 적으세요. 확신이 서지 않으면 빈 문자열로 두세요.'
            : '',
        ].filter(Boolean).join(' ');

    const encoder = new TextEncoder();
    const streamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        // Opus가 웹 검색을 여러 차례 반복하며 생각하는 동안 Edge Function의 idle timeout(무응답
        // 커넥션 종료)에 걸리지 않도록, parse-crew-resume과 동일하게 주기적으로 빈 바이트를 흘려
        // 커넥션을 유지한다.
        const keepAlive = setInterval(() => {
          try { controller.enqueue(encoder.encode('\n')); } catch { /* 이미 닫힌 컨트롤러 */ }
        }, 10000);

        (async () => {
          try {
            const stream = client.messages.stream({
              model: 'claude-opus-5-5',
              max_tokens: 16000,
              thinking: { type: 'adaptive' },
              tools: [{ type: 'web_search_20260209', name: 'web_search' } as Anthropic.Tool],
              messages: [{ role: 'user', content: instruction }],
              output_config: { format: zodOutputFormat(schema) },
            });
            for await (const _event of stream) {
              // 이벤트 자체는 쓰지 않음 — 웹 검색 중에도 업스트림 활동이 있을 때마다 커넥션이 살아있게 함.
            }
            const message = await stream.finalMessage();

            const textBlock = message.content.find(b => b.type === 'text');
            if (!textBlock || textBlock.type !== 'text') {
              controller.enqueue(encoder.encode(JSON.stringify({ error: '검색 결과를 해석하지 못했습니다', stop_reason: message.stop_reason })));
              return;
            }

            try {
              const parsed = schema.parse(JSON.parse(textBlock.text));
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
