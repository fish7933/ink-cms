-- 수식이 여러 개의 동적 필드(fee_item:/actual_cost: 등)를 합산해야 하는 경우(예: KSS
-- "승선공인 인지대 외" = 6개 실비 항목 합), 그 합산용 중간 필드들은 자기 행으로 보여줄 필요는
-- 없고 scope 계산에만 쓰여야 한다. is_hidden=true인 필드는 렌더러가 계산(scope)에는 포함하되
-- 화면/엑셀에 자기 행/열로는 출력하지 않는다.
ALTER TABLE invoice_document_fields ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT false;
