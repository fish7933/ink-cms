// 선주의 기존 청구서 샘플(엑셀/PDF)을 업로드하면 Claude가 섹션/열 구성을 읽어, 우리 쪽
// 계산 필드 레지스트리(getFieldRegistryManifest, invoice-fields/registry.ts)의 필드명에
// 매핑한 "템플릿 초안"을 제안한다. parse-crew-resume과 완전히 같은 패턴(Opus+zod v4
// zodOutputFormat+스트리밍 keepalive+엑셀→텍스트 변환)을 그대로 재사용한다.
// 1단계: 추출/제안만 — DB에 아무것도 쓰지 않는다(사람이 검토 화면에서 확정해야 저장됨).
import Anthropic from 'npm:@anthropic-ai/sdk@0.75.0';
import { z } from 'npm:zod@4';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk@0.75.0/helpers/zod';
import * as XLSX from 'npm:xlsx@0.18.5';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY')!;
const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// optional/nullable 전부 금지(parse-crew-resume과 같은 이유 — Claude 구조화 출력이 배열 안
// 객체의 optional 조합이 커지면 400으로 거부됨). 모르는 값은 빈 문자열로 채우도록 프롬프트에서 지시.
const DraftColumnSchema = z.object({
  group_label: z.string().describe('matrix_table 섹션에서 이 행이 속한 그룹 라벨(예: "급여", "대리점비"). row_table이거나 그룹이 없으면 빈 문자열.'),
  column_label: z.string().describe('원본 문서에 실제로 보이는 열/행 이름 그대로(번역하거나 바꾸지 말 것)'),
  matched_field_key: z.string().describe('availableFields 목록 중 이 열과 의미가 분명히 같다고 확신하는 항목의 key를 토씨 하나 틀리지 않고 그대로. 확신이 서지 않으면 반드시 빈 문자열.'),
  derivation_note: z.string().describe(
    '이 열이 매칭되는 단일 필드가 없고, 같은 섹션의 다른 열들을 더하거나 뺀 값으로 보이면, 그 계산을 한국어로 설명(예: "항목 A + 항목 B + 항목 C의 합"). ' +
    '단일 필드로 바로 매칭되거나(matched_field_key가 채워짐) 계산 관계를 알 수 없으면 빈 문자열.'
  ),
  literal_value: z.string().describe(
    '이 열이 데이터도 아니고 다른 열의 계산도 아니라, 모든 행에서 항상 똑같이 적히는 고정된 문자/기호라고 확신되면(예: ' +
    '체크 표시 "X", 구분선 "-", 고정된 라벨) 그 고정값을 그대로 적으세요. 그런 경우가 아니면 반드시 빈 문자열.'
  ),
});

const DraftSectionSchema = z.object({
  section_title: z.string().describe('이 섹션(시트명/탭 제목)을 원본 문서에 있는 그대로'),
  section_type: z.string().describe(
    '다음 중 정확히 하나: "cover_summary"(표지 — 레터헤드/문서번호/수신처 + 선박별 금액 요약), ' +
    '"row_table"(선원 1명, 실비 1건처럼 같은 종류의 항목이 반복되는 목록 — 항목마다 한 행), ' +
    '"matrix_table"(비용 항목마다 한 행, 선박마다 한 열인 표 — 예: 비용상세내역)'
  ),
  row_context: z.string().describe(
    '다음 중 정확히 하나: "ship_summary"(표지의 선박별 요약), "crew_salary_row"(선원 1명당 급여/수당 행), ' +
    '"actual_cost_entry"(승선/하선 실비 1건), "fleet_group"(선박-선대 매핑), "ship_totals"(선박별 비용 항목 매트릭스). ' +
    'availableFields에 나온 항목들의 context 값과 맞춰서, 이 섹션의 각 행이 실제로 어떤 종류의 데이터인지로 고르세요.'
  ),
  columns: z.array(DraftColumnSchema),
});

const DraftTemplateSchema = z.object({
  sections: z.array(DraftSectionSchema),
  unmapped_notes: z.array(z.string()).describe(
    '매칭되는 필드를 전혀 찾지 못했거나, 우리 시스템에 아직 없는 새로운 종류의 데이터로 보이거나, ' +
    '구조가 애매해서 사람이 직접 확인해야 하는 부분을 한 줄씩. 문제 없으면 빈 배열.'
  ),
});

function excelToText(bytes: Uint8Array): string {
  const workbook = XLSX.read(bytes, { type: 'array' });
  const parts: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const csv = XLSX.utils.sheet_to_csv(sheet, { FS: '\t' });
    parts.push(`--- 시트: ${sheetName} ---\n${csv}`);
  }
  return parts.join('\n\n');
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    const { fileName, mimeType, fileBase64, availableFields } = await req.json() as {
      fileName?: string; mimeType?: string; fileBase64?: string;
      availableFields?: { context: string; key: string; label: string; valueType: string }[];
    };
    if (!fileBase64 || !mimeType) {
      return new Response(JSON.stringify({ error: 'fileBase64, mimeType가 필요합니다' }), { status: 400, headers: CORS_HEADERS });
    }
    if (!availableFields || availableFields.length === 0) {
      return new Response(JSON.stringify({ error: 'availableFields가 필요합니다' }), { status: 400, headers: CORS_HEADERS });
    }

    const isPdf = mimeType === 'application/pdf';
    const isExcel = mimeType.includes('spreadsheet') || mimeType.includes('excel') || /\.(xlsx?|xlsm)$/i.test(fileName || '');
    const fileBytes = Uint8Array.from(atob(fileBase64), c => c.charCodeAt(0));

    const fieldsByContext = new Map<string, { key: string; label: string; valueType: string }[]>();
    for (const f of availableFields) {
      if (!fieldsByContext.has(f.context)) fieldsByContext.set(f.context, []);
      fieldsByContext.get(f.context)!.push({ key: f.key, label: f.label, valueType: f.valueType });
    }
    const fieldListText = Array.from(fieldsByContext.entries())
      .map(([context, fields]) => `[${context}]\n${fields.map(f => `  ${f.key} (${f.label}, ${f.valueType})`).join('\n')}`)
      .join('\n\n');

    const instruction = [
      '아래는 한 선주사(shipowner)에게 실제로 발행하는 관리비 청구서 샘플입니다. 양식은 선주마다 완전히 다릅니다.',
      '이 문서를 "섹션(시트/탭) 목록"으로 분해하고, 각 섹션의 각 열(또는 행)이 우리 시스템의 계산 필드 레지스트리 중',
      '무엇에 해당하는지 매핑해주세요. 아래는 사용 가능한 필드 전체 목록입니다(context별로 묶여 있음 — 한 섹션은',
      '반드시 하나의 context만 다룹니다):',
      '',
      fieldListText,
      '',
      '규칙: (1) column_label은 원본 문서에 실제로 적힌 이름 그대로 베끼세요(번역/수정 금지).',
      '(2) matched_field_key는 의미가 분명히 같다고 확신할 때만 채우고, 확신이 없으면 반드시 빈 문자열로 두세요 —',
      '잘못 매칭해서 엉뚱한 값이 들어가는 것보다 사람이 직접 확인하게 두는 편이 훨씬 낫습니다.',
      '(3) 위 필드 목록에는 모든 context에 공통으로 "_sequence"(행 번호/No.)와 "_period_label"(청구월/MONTH)이',
      '있습니다 — 열 제목이 행 순번이나 이 청구서의 청구 연월을 나타내면, 그 열은 선원/실비 등의 실제 데이터가',
      '아니라 문서 구조 자체에 속하므로 반드시 이 둘 중 하나로 matched_field_key를 채우세요(formula나',
      'literal_value로 돌리지 마세요). 단, section_type이 "cover_summary"인 섹션의 MONTH/VESSEL 열은 그',
      '섹션 자체가 이미 자동으로 처리하므로 매핑하지 마세요(아예 columns에 넣지 마세요).',
      '(4) 어느 필드와도 매칭되지 않지만 같은 섹션의 다른 열들을 더하거나 뺀 값으로 보이면 derivation_note에',
      '설명만 남기고(실제 수식 문법을 만들지 마세요 — 사람이 검토 화면에서 직접 수식을 입력합니다), ',
      'matched_field_key는 빈 문자열로 두세요.',
      '(5) 데이터도 계산도 아니라 모든 행에서 항상 똑같이 적히는 고정된 문자/기호(예: 체크 표시 "X", 구분선 "-")로',
      '보이면 literal_value에 그 값을 적고 matched_field_key/derivation_note는 빈 문자열로 두세요.',
      '(6) 위 어느 쪽도 아니면(새로운 종류의 데이터로 보임) unmapped_notes에 한 줄로 남기세요.',
    ].join('\n');

    const content: Anthropic.MessageParam['content'] = isPdf
      ? [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fileBase64 } },
          { type: 'text', text: instruction },
        ]
      : isExcel
        ? [
            { type: 'text', text: `${instruction}\n\n--- 청구서 내용(엑셀을 텍스트로 변환함) ---\n${excelToText(fileBytes)}` },
          ]
        : null;

    if (!content) {
      return new Response(JSON.stringify({ error: `지원하지 않는 파일 형식입니다: ${mimeType} (PDF 또는 엑셀만 가능)` }), { status: 400, headers: CORS_HEADERS });
    }

    // Opus 사고 시간이 150초를 넘으면 Edge Function idle timeout에 걸려 죽는 문제 — 10초마다
    // 개행 바이트를 흘려보내 커넥션을 계속 "활동 중"으로 유지한다(parse-crew-resume과 동일).
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const keepAlive = setInterval(() => {
          try { controller.enqueue(encoder.encode('\n')); } catch { /* 이미 닫힌 컨트롤러 */ }
        }, 10000);

        (async () => {
          try {
            const stream = client.messages.stream({
              model: 'claude-opus-5-5',
              max_tokens: 16000,
              messages: [{ role: 'user', content }],
              output_config: { format: zodOutputFormat(DraftTemplateSchema) },
            });
            for await (const _event of stream) {
              // 이벤트 자체는 쓰지 않음 — 업스트림에서도 활동이 있을 때마다 커넥션이 살아있게 함.
            }
            const message = await stream.finalMessage();

            const textBlock = message.content.find(b => b.type === 'text');
            if (!textBlock || textBlock.type !== 'text') {
              controller.enqueue(encoder.encode(JSON.stringify({ error: '드래프트 결과를 해석하지 못했습니다', stop_reason: message.stop_reason })));
              return;
            }

            try {
              const parsed = DraftTemplateSchema.parse(JSON.parse(textBlock.text));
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

    return new Response(body, { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: CORS_HEADERS });
  }
});
