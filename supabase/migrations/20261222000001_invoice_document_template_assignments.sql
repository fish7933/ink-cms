-- 청구서 템플릿을 선주 1명에 묶인 전용물이 아니라, 어느 선주에게나 배정할 수 있는 재사용
-- 가능한 "양식"으로 바꾼다(사용자 요청 2026-12-22 — "하나마린 청구서라 하더라도 KSS
-- 템플릿으로 만들 수 있도록"). 선주↔템플릿 매칭은 management_fee_templates의 owner 배정과
-- 같은 모양이지만, 거긴 여러 템플릿이 동시에 겹쳐 적용될 수 있는 "요율표"라 선주당 여러 행이
-- 허용되는 반면, 문서 템플릿은 "이 선주는 지금 어떤 양식을 쓰는가"라는 단일 포인터라
-- 선주당 정확히 1행(UNIQUE(owner_id))만 둔다 — 재배정 전까지 계속 그 템플릿으로 고정된다.

-- 1) 기존 owner_id 매핑(지금까지는 템플릿 자체에 선주가 박혀 있었음)을 배정 테이블로 이관
CREATE TABLE IF NOT EXISTS invoice_document_template_assignments (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  template_id UUID NOT NULL REFERENCES invoice_document_templates(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  UNIQUE(owner_id)
);

CREATE INDEX IF NOT EXISTS idx_invoice_doc_template_assign_template ON invoice_document_template_assignments(template_id);

ALTER TABLE invoice_document_template_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_invoice_document_template_assignments" ON invoice_document_template_assignments;
CREATE POLICY "allow_all_invoice_document_template_assignments" ON invoice_document_template_assignments FOR ALL USING (true);

INSERT INTO invoice_document_template_assignments (owner_id, template_id)
SELECT owner_id, id FROM invoice_document_templates WHERE owner_id IS NOT NULL
ON CONFLICT (owner_id) DO NOTHING;

-- 2) 템플릿 자체는 이제 선주에 묶이지 않는다 — "선주당 발행본 1개" 제약도 더 이상 의미가 없음
--    (여러 템플릿이 전부 published 상태로 공존하며 서로 다른 선주에게 배정될 수 있음).
DROP INDEX IF EXISTS idx_invoice_document_templates_published_owner;
ALTER TABLE invoice_document_templates DROP COLUMN IF EXISTS owner_id;
