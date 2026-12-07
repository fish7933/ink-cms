-- 급여 계산 기준일은 기본적으로 출국일(departure_date)이지만, 특수한 사정으로 계약서상
-- 시작일부터 급여를 계산해야 하는 경우를 위해 계약 단위로 예외를 둘 수 있게 한다
-- (사용자 요청 2026-12-04).
ALTER TABLE crew_contracts
  ADD COLUMN IF NOT EXISTS payroll_basis TEXT NOT NULL DEFAULT 'departure_date'
  CHECK (payroll_basis IN ('departure_date', 'contract_start_date'));
