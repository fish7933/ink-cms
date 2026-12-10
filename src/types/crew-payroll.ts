import type { TemplateMatrix } from '@/lib/salary-template-matrix';

export type CrewPayrollPeriodStatus = 'draft' | 'pending_approval' | 'confirmed';

export interface CrewPayrollPeriod {
  id: string;
  ship_id: string;
  year_month: string; // 'YYYY-MM'
  status: CrewPayrollPeriodStatus;
  currency: string;
  payment_date: string | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
  approval_document_id: string | null;
  memo: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CrewPayrollPeriodSummary extends CrewPayrollPeriod {
  ship_name: string;
  owner_name?: string;
  fleet_name?: string;
  payslip_count: number;
  total_net_amount: number;
}

export interface CrewPayslip {
  id: string;
  period_id: string;
  crew_member_id: string;
  embarkation_record_id: string | null;
  rank_id: string | null;
  rank_grade: string | null;
  period_start_date: string; // 그 달 실제 근무 시작일 (승선일과 월초 중 늦은 날)
  period_end_date: string;   // 그 달 실제 근무 종료일 (하선일과 월말 중 이른 날)
  days_served: number;
  days_in_month: number;
  base_amount: number;
  total_allowance: number;
  total_deduction: number;
  total_owner_billed: number;
  net_amount: number;
  currency: string;
  memo: string | null;
  created_at: string;
  updated_at: string;
}

// 명세서 항목 — source='template'은 선박 급여 템플릿에서, source='contract'는 선원 계약별
// 수당/공제(crew_contract_allowances)에서 가져온 것. payment_method='owner_billed'인
// 수당은 선주에게 별도 청구되는 금액이라 net_amount(실지급액) 합산에서 제외된다.
//
// payment_type: 급여 구성항목이 payment_type='deferred'(후불성, 예: 휴가비/LP)인 부분월(승선
// 중, 하선월 아님)에는 세 항목이 함께 생긴다 — 'immediate' 정상 어닝(이번달 번 금액, Total
// Earnings에 포함) + 'deferred_withhold' 공제(같은 금액을 즉시 되돌려받음, Total Deductions에
// 포함, 둘이 상쇄돼 그 달 net_amount에는 영향 없음) + 내부 추적용 'deferred_accrual'(급여대장/
// 이력에는 노출 안 하고, 후불성 리포트·명세서의 후불성 현황표에서만 사용, accrued_to_date에
// 누적액 기록). 하선월에는 그동안 쌓인 금액 전체가 'deferred_payout'(1건, net_amount 포함)으로
// 일괄 지급된다.
export interface CrewPayslipItem {
  id: string;
  payslip_id: string;
  source: 'template' | 'contract';
  category: 'earning' | 'deduction';
  name: string;
  payment_method: 'ship_direct' | 'owner_billed' | null;
  payment_type: 'immediate' | 'deferred_accrual' | 'deferred_payout' | 'deferred_withhold';
  standard_amount: number; // 일할계산 적용 전 월 기준액
  amount: number;          // 일할계산 적용 후 실제 반영 금액(deferred_payout은 승선 기간 전체 누적액)
  accrued_to_date: number | null; // deferred_accrual/deferred_withhold/payout 항목의 승선일~이 달 말 누적액
  description: string | null; // 급여 구성항목/수당유형의 설명 — 생성 시점 스냅샷
  display_order: number;
}

export interface CrewPayslipWithDetails extends CrewPayslip {
  crew_name: string;
  rank_name: string;
  rank_code: string;
  nationality?: string;
  items: CrewPayslipItem[];
  period_year_month?: string;
  period_status?: CrewPayrollPeriodStatus;
  // 승선기록의 실제(잘리지 않은) 승선일/하선일 — period_start_date/period_end_date는 달의
  // 시작/끝으로 잘려 있어서, 1일에 승선했거나 말일에 하선한 경우 "이번 달에 승선/하선했는지"를
  // 그것만으로는 구분할 수 없다(계속 승선 중인 선원과 값이 똑같아짐). 급여대장의 Joined/Signed
  // Off 배지는 이 실제 날짜를 달력상 월 범위와 비교해서 판정한다.
  actual_embark_date?: string | null;
  actual_disembark_date?: string | null;
}

// 급여대장(선박에 승선한 선원 전원을 한 표로) 출력/엑셀용 — 급여 구성항목(BW/OT/OA/LP 등)과
// 계약별 수당/공제를 "기본급" 한 칸으로 뭉치지 않고 항목명별 열(컬럼)로 모두 펼쳐 보여준다.
export interface CrewPayrollLedgerRow {
  crew_member_id: string;
  crew_name: string;
  rank_code: string;
  rank_grade: string | null;
  period_start_date: string;
  period_end_date: string;
  days_served: number;
  days_in_month: number;
  base_amount: number;
  allowance_by_name: Record<string, number>;
  gross_amount: number; // 기본급 + 수당(ship_direct만) 합계
  deduction_by_name: Record<string, number>;
  total_deduction: number;
  net_amount: number;
  owner_billed_amount: number; // 선주에게 별도 청구되는 수당 합계 (net_amount에는 포함 안 됨)
}

export interface CrewPayrollLedgerData {
  period: CrewPayrollPeriod;
  ship_name: string;
  owner_name?: string;
  fleet_name?: string;
  template_name?: string; // 이 선박에 적용된 급여 템플릿명
  template_matrix?: TemplateMatrix; // 그 템플릿의 직급/등급별 급여 항목 전체 내용
  // 급여표(BW/OT/OA/LP 등)와 계약별 수당(재고용수당 등)은 발생 근거가 다르므로(급여표 vs
  // 개별 계약) 급여대장에서도 상병수당처럼 별도 그룹으로 보여준다 — 하나로 뭉친
  // allowance_columns는 더 이상 쓰지 않음(2026-12-08, 사용자 요청).
  template_columns: string[];
  contract_allowance_columns: string[];
  deduction_columns: string[];
  rows: CrewPayrollLedgerRow[];
}

// 월별 전 선박 대시보드 한 행 — 그 달 회차가 없는 선박도 status='none'으로 표시된다.
export interface CrewPayrollDashboardRow {
  ship_id: string;
  ship_name: string;
  owner_id?: string;
  owner_name?: string;
  fleet_id?: string;
  fleet_name?: string;
  period_id: string | null;
  status: CrewPayrollPeriodStatus | 'none';
  payslip_count: number;
  total_net_amount: number;
  total_owner_billed: number;
}

// 선원 개인의 월별 급여 이력 한 행 — 급여대장 화면에서 직급/이름을 클릭하면 이 선원의
// 전체 승선 이력(선박이 바뀌어도 전부) 급여를 월별로 모아 보여준다. 급여대장과 동일하게
// 급여 구성항목/계약 수당/공제를 항목명별로 모두 펼쳐서(allowance_by_name/deduction_by_name)
// 보여준다 — 요약(기본급/수당 합계)만 보여주지 않는다.
export interface CrewPayrollHistoryRow {
  payslip_id: string;
  period_id: string;
  year_month: string;
  ship_name: string;
  status: CrewPayrollPeriodStatus;
  rank_code: string;
  rank_grade: string | null;
  period_start_date: string;
  period_end_date: string;
  days_served: number;
  days_in_month: number;
  allowance_by_name: Record<string, number>;
  gross_amount: number;
  deduction_by_name: Record<string, number>;
  total_deduction: number;
  total_owner_billed: number;
  net_amount: number;
  // 승선기록의 실제(잘리지 않은) 승선일/하선일 — actual_embark_date/actual_disembark_date와
  // 동일한 이유로 CrewPayslipWithDetails에도 있음(월초/월말 배지 판정용).
  actual_embark_date?: string | null;
  actual_disembark_date?: string | null;
}

// 후불성(deferred) 급여 항목 현황 한 행 — 선원+선박+항목 단위로, 그 달 적립액/누적 잔액/
// 그 달 지급액을 회사 내부 관점(부채 성격)에서 볼 수 있게 한다.
export interface CrewDeferredPayRow {
  payslip_id: string; // 하선 일괄지급(Lump Sum) 내역서 인쇄용(/print/deferred-pay-statement/:payslipId)
  crew_member_id: string;
  crew_name: string;
  rank_code: string;
  owner_id?: string;
  owner_name?: string;
  fleet_id?: string;
  fleet_name?: string;
  ship_id: string;
  ship_name: string;
  embark_date: string;
  disembark_date: string | null; // 이번 달에 하선한 경우만 값이 있음(그 외엔 null)
  item_name: string; // 접미사(Accrued/Lump Sum) 뗀 기본 항목명, 예: "LP"
  monthly_accrual: number; // 이번 달 적립액(아직 안 쌓인 잔액에 더해지는 몫)
  accrued_to_date: number; // 승선일부터 이번 달까지 쌓인 총액(지급 여부와 무관한 원 수치)
  payout_this_month: number; // 이번 달에 하선 등으로 일괄 지급된 금액(없으면 0)
}

// 선원 1명의 후불성 적립 히스토리 한 행 — 전체 승선 이력(선박이 바뀌어도 전부)에 걸쳐
// 월별 적립액/누적 잔액/지급액을 모아 보여준다. itemName을 지정하면 그 항목 하나만 필터링.
export interface CrewDeferredPayHistoryRow {
  period_id: string;
  year_month: string;
  ship_name: string;
  status: CrewPayrollPeriodStatus;
  item_name: string;
  monthly_accrual: number;
  accrued_to_date: number;
  payout_this_month: number;
}

export type CrewPayrollBillingGroupLevel = 'owner' | 'fleet' | 'ship';

export interface CrewPayrollBillingShipSection {
  ship_id: string;
  ship_name: string;
  owner_name?: string;
  fleet_name?: string;
  template_name?: string; // 이 선박에 적용된 급여 템플릿명
  template_matrix?: TemplateMatrix;
  period_year_month: string;
  template_columns: string[];
  contract_allowance_columns: string[];
  deduction_columns: string[];
  rows: CrewPayrollLedgerRow[];
  subtotal_net: number;
  subtotal_owner_billed: number;
}

export interface CrewPayrollBillingData {
  year_month: string;
  group_level: CrewPayrollBillingGroupLevel;
  group_label: string; // "전체" 또는 선택된 선주/플릿/선박 이름
  ships: CrewPayrollBillingShipSection[];
  grand_total_net: number;
  grand_total_owner_billed: number;
}
