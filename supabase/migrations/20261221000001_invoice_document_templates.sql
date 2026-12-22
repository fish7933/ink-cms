-- 선주별 청구서 "문서 구조"(섹션/열/레이아웃) 템플릿 엔진. management_fee_templates(요율
-- 매트릭스 — "항목당 얼마")와는 완전히 다른 레이어다: 이 테이블들은 "청구서에 어떤 섹션/열이
-- 있는가"만 다루고, 금액 계산에는 전혀 관여하지 않는다(사용자 요청 2026-12-21 — "선주마다
-- 청구서가 완전히 다른 섹션/계산식/페이지 구성이라 공통 엔진이 필요하다").

CREATE TABLE IF NOT EXISTS invoice_document_templates (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  owner_id UUID REFERENCES companies(id) ON DELETE CASCADE, -- null = 미배정 초안(라이브러리/AI 드래프트 검토 중)
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ai_draft')),
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- 선주당 발행본(published)은 하나만 존재한다. owner_id가 null인 초안은 여러 개 있어도 된다.
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_document_templates_published_owner
  ON invoice_document_templates(owner_id) WHERE status = 'published';

CREATE TABLE IF NOT EXISTS invoice_document_sections (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  template_id UUID NOT NULL REFERENCES invoice_document_templates(id) ON DELETE CASCADE,
  section_key TEXT NOT NULL, -- 안정적인 slug — 시트명/탭 id로 쓰임
  title TEXT NOT NULL, -- 화면/엑셀에 보일 제목(예: '급여&수당')
  section_type TEXT NOT NULL CHECK (section_type IN ('cover_summary', 'row_table', 'matrix_table')),
  row_context TEXT NOT NULL CHECK (row_context IN ('ship_summary', 'crew_salary_row', 'actual_cost_entry', 'fleet_group', 'ship_totals')),
  display_order INT NOT NULL DEFAULT 0,
  config JSONB NOT NULL DEFAULT '{}'::jsonb, -- 섹션 타입별 세부 설정(고정열 수, 안내문구 등)
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  UNIQUE (template_id, section_key)
);

CREATE INDEX IF NOT EXISTS idx_invoice_document_sections_template ON invoice_document_sections(template_id, display_order);

CREATE TABLE IF NOT EXISTS invoice_document_fields (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  section_id UUID NOT NULL REFERENCES invoice_document_sections(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL, -- 이 섹션 안에서의 변수명 — 다른 필드의 formula가 이 이름으로 참조
  display_order INT NOT NULL DEFAULT 0,
  group_label TEXT, -- matrix_table 전용 행 그룹 라벨(예: '급여', '대리점비')
  column_label TEXT NOT NULL, -- 실제로 보일 한글 헤더/행 텍스트(예: 'B/W', '재고용수당')
  field_ref TEXT, -- 계산 필드 레지스트리의 필드명(row_context 범위 내). formula와 둘 중 하나는 필수.
  formula TEXT, -- 같은 섹션 내 더 낮은 display_order의 field_key만 참조하는 안전한 수식(expr-eval)
  value_type TEXT NOT NULL DEFAULT 'number' CHECK (value_type IN ('number', 'text', 'date')),
  number_format TEXT, -- xlsx numFmt 문자열, 예: '#,##0.00'
  is_frozen BOOLEAN NOT NULL DEFAULT false,
  is_bold BOOLEAN NOT NULL DEFAULT false,
  is_total_highlight BOOLEAN NOT NULL DEFAULT false,
  width_hint INT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  CHECK (field_ref IS NOT NULL OR formula IS NOT NULL),
  UNIQUE (section_id, field_key)
);

CREATE INDEX IF NOT EXISTS idx_invoice_document_fields_section ON invoice_document_fields(section_id, display_order);

ALTER TABLE invoice_document_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_document_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_document_fields ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_invoice_document_templates" ON invoice_document_templates;
CREATE POLICY "allow_all_invoice_document_templates" ON invoice_document_templates FOR ALL USING (true);
DROP POLICY IF EXISTS "allow_all_invoice_document_sections" ON invoice_document_sections;
CREATE POLICY "allow_all_invoice_document_sections" ON invoice_document_sections FOR ALL USING (true);
DROP POLICY IF EXISTS "allow_all_invoice_document_fields" ON invoice_document_fields;
CREATE POLICY "allow_all_invoice_document_fields" ON invoice_document_fields FOR ALL USING (true);
