-- 선원 급여 실지급액 환산용 환율은 선주 청구서(관리비) 환율과 서로 다른 목적/값을 가질 수 있어
-- 완전히 별도 테이블로 분리한다(사용자 지시, 2026-12-10 — "선원 급여 환율과 청구 환율은
-- 구분되어야 한다"). 구조는 management_fee_exchange_rates와 동일.
CREATE TABLE IF NOT EXISTS crew_payroll_exchange_rates (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  year_month TEXT NOT NULL, -- 'YYYY-MM'
  currency_code TEXT NOT NULL, -- 'IDR', 'MMK' 등 (선원 국적의 자국 화폐)
  rate_to_usd NUMERIC(12,4) NOT NULL, -- 1 USD 당 그 통화 금액
  rate_basis_note TEXT NULL, -- 어떤 기준의 환율인지(예: "12/5 KEB하나 최초고시 매매기준율")
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
  UNIQUE (year_month, currency_code)
);

CREATE INDEX IF NOT EXISTS idx_crew_payroll_exchange_rates_month ON crew_payroll_exchange_rates(year_month);

ALTER TABLE crew_payroll_exchange_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_crew_payroll_exchange_rates" ON crew_payroll_exchange_rates;
CREATE POLICY "allow_all_crew_payroll_exchange_rates" ON crew_payroll_exchange_rates FOR ALL USING (true);
