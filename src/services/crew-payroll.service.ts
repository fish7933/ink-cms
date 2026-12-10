import { supabase } from '@/lib/supabase';
import { getEffectiveTemplateMapForShips, getEffectiveTemplateForShip, getSalaryComponents } from '@/lib/salary-store';
import { getRanks } from '@/services/rank.service';
import { buildSalaryTemplateMatrix } from '@/lib/salary-template-matrix';
import { approvalDocumentService } from '@/services/approval-document.service';
import { orgChartService } from '@/services/org-chart.service';
import { getCompanyInfo } from '@/services/company-info.service';
import { crewDisplayName } from '@/lib/utils';
import { buildCrewPayrollLedgerWorkbook } from '@/utils/crew-payroll-export';
import * as XLSX from 'xlsx-js-style';
import type { SalaryTemplate } from '@/lib/salary-store';
import type { AllowancePaymentBasis, CrewContractAllowanceWithDetails } from '@/types/allowance';
import type {
  CrewPayrollPeriod,
  CrewPayrollPeriodSummary,
  CrewPayslip,
  CrewPayslipItem,
  CrewPayslipWithDetails,
  CrewPayrollLedgerData,
  CrewPayrollDashboardRow,
  CrewDeferredPayRow,
  CrewDeferredPayHistoryRow,
  CrewPayrollHistoryRow,
  CrewPayrollPeriodStatus,
} from '@/types/crew-payroll';

function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
function monthRange(yearMonth: string): { start: string; end: string } {
  return { start: `${yearMonth}-01`, end: `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, '0')}` };
}
function daysBetweenInclusive(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000) + 1;
}

// 후불성(payment_type='deferred') 급여항목은 매월 지급되지 않고 누적만 되다가 하선월에
// 일괄 지급된다 — 승선일부터 throughDate(보통 그 달 말, 하선월이면 하선일)까지 걸친 모든
// 달을 실제 달력 기준으로 훑어, 각 달의 일할계산(기존 월별 계산과 동일한 공식)을 더한 게
// 그 시점까지의 누적액이다. 등급/직급이 계약 기간 중 안 바뀐다는 전제(승선기록 1건=고정
// rank_grade)로, 현재 유효한 월 기준액(monthlyRate)을 전 기간에 동일 적용한다.
function sumDeferredAccrualThroughDate(embarkDate: string, throughDate: string, monthlyRate: number, daysBasis: '30' | 'actual' = 'actual'): number {
  let total = 0;
  let cursor = embarkDate.slice(0, 7);
  const lastMonth = throughDate.slice(0, 7);
  while (cursor <= lastMonth) {
    const { start, end } = monthRange(cursor);
    const totalDays = daysBasis === '30' ? 30 : daysInMonth(cursor);
    const overlapStart = embarkDate > start ? embarkDate : start;
    const overlapEnd = throughDate < end ? throughDate : end;
    if (overlapStart <= overlapEnd) {
      const daysServed = daysBetweenInclusive(overlapStart, overlapEnd);
      total += Math.round(monthlyRate * daysServed / totalDays);
    }
    const [y, m] = cursor.split('-').map(Number);
    const next = new Date(y, m, 1); // m은 1-indexed 월이라 그대로 넘기면 다음 달 1일
    cursor = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  }
  return total;
}

interface AllowanceMonthResult {
  include: boolean; // false면 이번 달 명세서에 이 항목을 아예 올리지 않는다
  amount: number; // include=true일 때 이번 달 지급액
  accruedToDate: number; // disembark_settlement의 누적 현황 표시용(승선 중인 달에도 채워짐)
}

// 계약 수당/공제 항목(payment_basis)이 이번 달 급여명세에 어떻게 반영되는지 결정하는 유일한
// 통로 — 이 해석 로직이 여러 곳에 흩어지면, rotation.service.ts가 이미 삭제된 컬럼을 계속
// 참조하던 것과 같은 "한쪽만 고치고 잊는" 사고가 재발한다.
function resolveAllowanceForMonth(params: {
  paymentBasis: AllowancePaymentBasis;
  standardAmount: number;
  embarkDate: string; // rec.embark_date — 승선월 판정은 계약이 아니라 실제 승선기록 기준
  payStart: string;
  payEnd: string | null;
  yearMonth: string;
  overlapEnd: string;
  ratio: number;
  daysBasis: '30' | 'actual';
}): AllowanceMonthResult {
  const { paymentBasis, standardAmount, embarkDate, payStart, payEnd, yearMonth, overlapEnd, ratio, daysBasis } = params;

  if (paymentBasis === 'monthly') {
    // 매 활성월 일할계산 (기존 동작 그대로)
    return { include: true, amount: Math.round(standardAmount * ratio), accruedToDate: 0 };
  }

  if (paymentBasis === 'on_embark_once') {
    // 승선월(embark_date가 속한 달)에만 일할계산 없이 전액 1회. 다른 달은 완전히 제외한다.
    if (embarkDate.slice(0, 7) !== yearMonth) return { include: false, amount: 0, accruedToDate: 0 };
    return { include: true, amount: standardAmount, accruedToDate: 0 };
  }

  // 'disembark_settlement': 급여 후불성(deferred) 항목과 동일한 방식 — 승선 중에는 누적만
  // 되다가(그 달엔 지급 안 함) 하선월에 그동안 쌓인 전액을 지급한다.
  const cumulativeToDate = sumDeferredAccrualThroughDate(payStart, overlapEnd, standardAmount, daysBasis);
  const isDisembarkMonth = !!payEnd && payEnd.slice(0, 7) === yearMonth;
  if (isDisembarkMonth) return { include: true, amount: cumulativeToDate, accruedToDate: cumulativeToDate };
  return { include: false, amount: 0, accruedToDate: cumulativeToDate };
}

interface GeneratedItem {
  source: 'template' | 'contract';
  category: 'earning' | 'deduction';
  name: string;
  payment_method: 'ship_direct' | 'owner_billed' | null;
  payment_type: 'immediate' | 'deferred_accrual' | 'deferred_payout' | 'deferred_withhold';
  standard_amount: number;
  amount: number;
  accrued_to_date: number | null;
  description: string | null;
  display_order: number;
}

interface TemplateItemWithComponent {
  rank?: string;
  rank_grade?: string | null;
  amount: number;
  component: { name: string; component_type: 'earning' | 'deduction'; payment_type: 'monthly' | 'deferred'; description?: string | null; skip_deduction_on_partial_month?: boolean; display_order: number };
}

interface EmbarkRecord {
  id: string;
  ship_id: string;
  crew_member_id: string;
  rank_id: string | null;
  rank_grade: string | null;
  embark_date: string;
  disembark_date: string | null;
  departure_date: string | null; // 출국일 — 급여 계산 기준일(있으면 embark_date 대신 이 날짜부터 지급)
  return_date: string | null; // 귀국일 — 급여 계산 기준일(있으면 disembark_date 대신 이 날짜까지 지급)
}

interface ContractRow {
  id: string;
  crew_member_id: string;
  ship_id: string;
  start_date: string;
  end_date: string;
  // 급여 계산 기준일 — 기본값은 출국일(departure_date, 없으면 승선일)이지만, 특수한 사정으로
  // 계약서상 시작일부터 급여를 계산해야 하는 계약은 이 값을 'contract_start_date'로 둔다
  // (사용자 요청 2026-12-04).
  payroll_basis: 'departure_date' | 'contract_start_date';
}

interface BuiltPayslip {
  embarkation_record_id: string;
  crew_member_id: string;
  rank_id: string | null;
  rank_grade: string | null;
  period_start_date: string;
  period_end_date: string;
  days_served: number;
  days_in_month: number;
  base_amount: number;
  total_allowance: number;
  total_deduction: number;
  total_owner_billed: number;
  net_amount: number;
  currency: string;
  items: GeneratedItem[];
}

// 순수 함수 — DB 호출 없이, 미리 벌크로 읽어온 데이터(Map)에서만 조회해 한 선박의 명세서들을
// 계산한다. 여러 선박을 한 번에 생성할 때도, 선박 1척만 생성할 때도 이 함수 하나로 처리한다.
function buildShipPayslips(input: {
  shipId: string;
  yearMonth: string;
  templateCurrency: string | undefined;
  templateItems: TemplateItemWithComponent[];
  records: EmbarkRecord[];
  rankNameById: Map<string, string>;
  contractsByCrewMember: Map<string, ContractRow[]>;
  allowanceItemsByContractId: Map<string, CrewContractAllowanceWithDetails[]>;
  // 선주별 급여 일할계산 기준(선주사 수정 화면의 "급여 월 계산 기준") — '30'이면 그 달과
  // 무관하게 항상 30일 기준으로, 기본값 'actual'이면 그 달 실제 일수 기준으로 나눈다.
  daysBasis?: '30' | 'actual';
}): BuiltPayslip[] {
  const { shipId, yearMonth, templateCurrency, templateItems, records, rankNameById, contractsByCrewMember, allowanceItemsByContractId, daysBasis = 'actual' } = input;
  const { start, end } = monthRange(yearMonth);
  const totalDays = daysBasis === '30' ? 30 : daysInMonth(yearMonth);
  const results: BuiltPayslip[] = [];

  for (const rec of records) {
    // 그 승선 시점(embark_date)에 유효했던 계약 — 현재 status가 아니라 계약기간으로 판단.
    // 수당 매칭뿐 아니라(아래) 급여 계산 기준일 판단에도 쓴다(사용자 요청 2026-12-04).
    const candidateContracts = (contractsByCrewMember.get(rec.crew_member_id) || [])
      .filter(c => c.ship_id === shipId && c.start_date <= rec.embark_date && c.end_date >= rec.embark_date)
      .sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
    const contract = candidateContracts[0];

    // 급여 계산 기준일은 원칙적으로 출국일/귀국일이다(승선일/하선일 아님) — 입력이 안 된
    // 경우에만 승선일/하선일로 대체한다. 다만 그 계약에 "계약 시작일을 급여 시작일로 적용"
    // (payroll_basis='contract_start_date') 옵션이 켜져 있으면, 특수한 사정으로 실제
    // 출국일이 아니라 계약서상 시작일부터 급여를 계산한다.
    const payStart = contract?.payroll_basis === 'contract_start_date'
      ? contract.start_date
      : (rec.departure_date || rec.embark_date);
    const payEnd = rec.return_date || rec.disembark_date;
    const overlapStart = payStart > start ? payStart : start;
    const overlapEnd = payEnd && payEnd < end ? payEnd : end;
    const daysServed = Math.max(0, Math.min(daysBetweenInclusive(overlapStart, overlapEnd), totalDays));
    const ratio = totalDays > 0 ? daysServed / totalDays : 0;

    const items: GeneratedItem[] = [];
    const rankName = rec.rank_id ? rankNameById.get(rec.rank_id) : undefined;
    if (rankName) {
      const rankItems = templateItems.filter(i => i.rank === rankName);
      const gradeSpecific = rankItems.filter(i => (i.rank_grade || null) === (rec.rank_grade || null));
      const matched = gradeSpecific.length > 0 ? gradeSpecific : rankItems.filter(i => !i.rank_grade);
      matched.forEach((i, idx) => {
        const standard = Number(i.amount);
        const isDeduction = i.component.component_type === 'deduction';
        const isDeferred = !isDeduction && i.component.payment_type === 'deferred';

        if (!isDeferred) {
          // 공제 항목 중 "부분월(승/하선월)에는 공제 안 함" 옵션이 켜진 항목은, 이 달이
          // 그 선원에게 부분월(ratio < 1)이면 일할계산 대신 0으로 처리한다.
          const skipDeductionThisMonth = isDeduction && i.component.skip_deduction_on_partial_month && ratio < 1;
          items.push({
            source: 'template',
            category: isDeduction ? 'deduction' : 'earning',
            name: i.component.name,
            payment_method: null,
            payment_type: 'immediate',
            standard_amount: standard,
            amount: skipDeductionThisMonth ? 0 : Math.round(standard * ratio),
            accrued_to_date: null,
            description: i.component.description || null,
            display_order: idx,
          });
          return;
        }

        // 후불성 급여 — 승선 중이든 하선월이든 매달 동일하게 처리한다: 이번달 번 만큼을
        // 정상 어닝(Total Earnings)에 반영하고, 같은 금액을 공제(Total Deductions)로 즉시
        // 되돌려받는 형태로 명세서/급여대장에 투명하게 보여준다 — "매달 정산되지만 지금 주지
        // 않고 별도로 정산한다"는 사실이 어닝/공제 양쪽에 드러나게 하기 위함이며, 이 두 항목은
        // 항상 같은 금액이라 그 달 net_amount에는 영향이 없다. 내부 추적용 "(Accrued)" 항목도
        // 매달 그대로 쌓아 누적액을 기록한다(후불성 리포트·명세서의 후불성 현황표용, 급여대장/
        // 이력의 정상 어닝·공제 열에는 노출하지 않음 — 위 두 항목이 이미 그 관계를 보여주므로
        // 중복 노출 방지). 하선월에는 추가로 그동안 쌓인 전체 누적액을 "(Lump Sum)" 항목으로
        // 별도 남긴다 — 이 항목은 net_amount 계산에서 제외되며(급여와는 별도로 정산), 급여대장의
        // 별도 "Deferred Pay" 구간(상병급여와 비슷한 형태)에서 하선 선원별로 표기된다.
        const isDisembarkMonth = !!payEnd && payEnd >= start && payEnd <= end;
        const thisMonthAmount = Math.round(standard * ratio);
        const cumulativeToDate = sumDeferredAccrualThroughDate(payStart, overlapEnd, standard, daysBasis);

        items.push({
          source: 'template',
          category: 'earning',
          name: `${i.component.name} (Accrued)`,
          payment_method: null,
          payment_type: 'deferred_accrual',
          standard_amount: standard,
          amount: thisMonthAmount,
          accrued_to_date: cumulativeToDate,
          description: i.component.description || null,
          display_order: idx,
        });
        items.push({
          source: 'template',
          category: 'earning',
          name: i.component.name,
          payment_method: null,
          payment_type: 'immediate',
          standard_amount: standard,
          amount: thisMonthAmount,
          accrued_to_date: null,
          description: i.component.description || null,
          display_order: idx,
        });
        items.push({
          source: 'template',
          category: 'deduction',
          name: `${i.component.name} (Deferred)`,
          payment_method: null,
          payment_type: 'deferred_withhold',
          standard_amount: standard,
          amount: thisMonthAmount,
          accrued_to_date: cumulativeToDate,
          description: i.component.description || null,
          display_order: idx,
        });
        if (isDisembarkMonth && cumulativeToDate > 0) {
          items.push({
            source: 'template',
            category: 'earning',
            name: `${i.component.name} (Lump Sum)`,
            payment_method: null,
            payment_type: 'deferred_payout',
            standard_amount: standard,
            amount: cumulativeToDate,
            accrued_to_date: cumulativeToDate,
            description: i.component.description || null,
            display_order: idx + 50,
          });
        }
      });
    }

    if (contract) {
      const contractItems = allowanceItemsByContractId.get(contract.id) || [];
      contractItems.forEach((a, idx) => {
        const standard = Number(a.amount);
        const monthResult = resolveAllowanceForMonth({
          paymentBasis: a.payment_basis,
          standardAmount: standard,
          embarkDate: rec.embark_date,
          payStart,
          payEnd,
          yearMonth,
          overlapEnd,
          ratio,
          daysBasis,
        });
        if (!monthResult.include) return; // on_embark_once의 다른 달, disembark_settlement의 승선 중인 달 등
        items.push({
          source: 'contract',
          category: a.kind === 'deduction' ? 'deduction' : 'earning',
          name: a.allowance_item_name,
          payment_method: a.kind === 'allowance' ? a.payment_method : null,
          payment_type: a.payment_basis === 'disembark_settlement' ? 'deferred_payout' : 'immediate',
          standard_amount: standard,
          amount: monthResult.amount,
          accrued_to_date: a.payment_basis === 'disembark_settlement' ? monthResult.accruedToDate : null,
          description: a.allowance_item_description || null,
          display_order: 100 + idx,
        });
      });
    }

    const baseAmount = items.filter(i => i.source === 'template' && i.category === 'earning' && i.payment_type !== 'deferred_accrual' && i.payment_type !== 'deferred_payout').reduce((s, i) => s + i.amount, 0);
    const allowanceAmount = items.filter(i => i.category === 'earning' && i.source === 'contract' && i.payment_method !== 'owner_billed').reduce((s, i) => s + i.amount, 0);
    const ownerBilledAmount = items.filter(i => i.category === 'earning' && i.source === 'contract' && i.payment_method === 'owner_billed').reduce((s, i) => s + i.amount, 0);
    const deductionAmount = items.filter(i => i.category === 'deduction').reduce((s, i) => s + i.amount, 0);
    const netAmount = baseAmount + allowanceAmount - deductionAmount;

    results.push({
      embarkation_record_id: rec.id,
      crew_member_id: rec.crew_member_id,
      rank_id: rec.rank_id,
      rank_grade: rec.rank_grade,
      period_start_date: overlapStart,
      period_end_date: overlapEnd,
      days_served: daysServed,
      days_in_month: totalDays,
      base_amount: baseAmount,
      total_allowance: allowanceAmount,
      total_deduction: deductionAmount,
      total_owner_billed: ownerBilledAmount,
      net_amount: netAmount,
      currency: templateCurrency || 'USD',
      items,
    });
  }

  return results;
}

export interface GeneratePayrollResult {
  succeeded: { shipId: string; periodId: string; payslipCount: number }[];
  skipped: { shipId: string; reason: 'no_crew' | 'already_exists' }[];
  failed: { shipId: string; error: string }[];
}

// 승선 중인데 유효한(결재 승인된) 계약이 없는 선원 — 급여대장 경고용(사용자 요청 2026-12-04).
export interface UnconfirmedContractCrewRow {
  crew_member_id: string;
  crew_name: string;
  rank_label: string;
  embark_date: string;
  reason: 'no_contract' | 'not_approved';
}

export const crewPayrollService = {
  async getPayrollPeriods(shipId?: string): Promise<CrewPayrollPeriodSummary[]> {
    let query = supabase
      .from('crew_payroll_periods')
      .select('*, ships!ship_id(name, owner_id, fleet_id)')
      .order('year_month', { ascending: false });
    if (shipId) query = query.eq('ship_id', shipId);
    const { data, error } = await query;
    if (error) { console.error('Error fetching crew payroll periods:', error); return []; }
    if (!data || data.length === 0) return [];

    const periodIds = data.map(p => p.id);
    const { data: payslips } = await supabase.from('crew_payslips').select('period_id, net_amount').in('period_id', periodIds);
    const summaryMap = new Map<string, { count: number; total: number }>();
    for (const p of (payslips || [])) {
      const cur = summaryMap.get(p.period_id) || { count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(p.net_amount);
      summaryMap.set(p.period_id, cur);
    }

    const ownerIds = [...new Set(data.map(p => (p.ships as { owner_id?: string } | null)?.owner_id).filter((v): v is string => !!v))];
    const fleetIds = [...new Set(data.map(p => (p.ships as { fleet_id?: string } | null)?.fleet_id).filter((v): v is string => !!v))];
    const [{ data: owners }, { data: fleets }] = await Promise.all([
      ownerIds.length > 0 ? supabase.from('companies').select('id, name').in('id', ownerIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      fleetIds.length > 0 ? supabase.from('fleets').select('id, name').in('id', fleetIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    ]);
    const ownerNameById = new Map((owners || []).map(o => [o.id, o.name]));
    const fleetNameById = new Map((fleets || []).map(f => [f.id, f.name]));

    return data.map(p => {
      const ship = p.ships as { name?: string; owner_id?: string; fleet_id?: string } | null;
      const summary = summaryMap.get(p.id) || { count: 0, total: 0 };
      return {
        ...p,
        ship_name: ship?.name || '',
        owner_name: ship?.owner_id ? ownerNameById.get(ship.owner_id) : undefined,
        fleet_name: ship?.fleet_id ? fleetNameById.get(ship.fleet_id) : undefined,
        payslip_count: summary.count,
        total_net_amount: summary.total,
      } as CrewPayrollPeriodSummary;
    });
  },

  async getPayrollPeriodById(id: string): Promise<CrewPayrollPeriod | null> {
    const { data, error } = await supabase.from('crew_payroll_periods').select('*').eq('id', id).single();
    if (error) { console.error('Error fetching crew payroll period:', error); return null; }
    return data;
  },

  // 월별 전 선박(최대 200척) 대시보드용 집계 — 선박 수와 무관하게 고정된 소수 쿼리로 처리한다.
  // 그 달 회차가 없는 선박도 status='none'으로 한 행씩 포함된다.
  async getDashboardRows(
    yearMonth: string,
    ships: { id: string; name: string; owner_id?: string; fleet_id?: string }[]
  ): Promise<CrewPayrollDashboardRow[]> {
    if (ships.length === 0) return [];
    const shipIds = ships.map(s => s.id);

    const { data: periods } = await supabase
      .from('crew_payroll_periods')
      .select('id, ship_id, status')
      .eq('year_month', yearMonth)
      .in('ship_id', shipIds);
    const periodByShip = new Map((periods || []).map(p => [p.ship_id, p]));

    const periodIds = (periods || []).map(p => p.id);
    const { data: payslips } = periodIds.length > 0
      ? await supabase.from('crew_payslips').select('period_id, net_amount, total_owner_billed').in('period_id', periodIds)
      : { data: [] as { period_id: string; net_amount: number; total_owner_billed: number }[] };
    const summaryByPeriod = new Map<string, { count: number; net: number; ownerBilled: number }>();
    for (const p of payslips || []) {
      const cur = summaryByPeriod.get(p.period_id) || { count: 0, net: 0, ownerBilled: 0 };
      cur.count += 1;
      cur.net += Number(p.net_amount);
      cur.ownerBilled += Number(p.total_owner_billed);
      summaryByPeriod.set(p.period_id, cur);
    }

    const ownerIds = [...new Set(ships.map(s => s.owner_id).filter((v): v is string => !!v))];
    const fleetIds = [...new Set(ships.map(s => s.fleet_id).filter((v): v is string => !!v))];
    const [{ data: owners }, { data: fleets }] = await Promise.all([
      ownerIds.length > 0 ? supabase.from('companies').select('id, name').in('id', ownerIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      fleetIds.length > 0 ? supabase.from('fleets').select('id, name').in('id', fleetIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    ]);
    const ownerNameById = new Map((owners || []).map(o => [o.id, o.name]));
    const fleetNameById = new Map((fleets || []).map(f => [f.id, f.name]));

    // 아직 회차가 없는 선박은, 그 달에 승선 기록이 하나도 없으면 목록에서 아예 뺀다 —
    // 회차가 이미 있는 선박은(하선 등으로 지금은 승선자가 없어졌어도) 계속 보여준다.
    const shipIdsWithoutPeriod = ships.map(s => s.id).filter(id => !periodByShip.has(id));
    let shipIdsWithCrewThisMonth: Set<string> | null = null;
    if (shipIdsWithoutPeriod.length > 0) {
      const { start, end } = monthRange(yearMonth);
      const { data: records } = await supabase
        .from('crew_embarkation_records')
        .select('ship_id')
        .in('ship_id', shipIdsWithoutPeriod)
        .lte('embark_date', end)
        .or(`disembark_date.is.null,disembark_date.gte.${start}`);
      shipIdsWithCrewThisMonth = new Set((records || []).map(r => r.ship_id));
    }

    return ships
      .filter(s => periodByShip.has(s.id) || shipIdsWithCrewThisMonth?.has(s.id))
      .map(s => {
      const period = periodByShip.get(s.id);
      const summary = period ? summaryByPeriod.get(period.id) : undefined;
      return {
        ship_id: s.id,
        ship_name: s.name,
        owner_id: s.owner_id,
        owner_name: s.owner_id ? ownerNameById.get(s.owner_id) : undefined,
        fleet_id: s.fleet_id,
        fleet_name: s.fleet_id ? fleetNameById.get(s.fleet_id) : undefined,
        period_id: period?.id ?? null,
        status: period?.status ?? 'none',
        payslip_count: summary?.count ?? 0,
        total_net_amount: summary?.net ?? 0,
        total_owner_billed: summary?.ownerBilled ?? 0,
      } as CrewPayrollDashboardRow;
    });
  },

  // 선원 개인의 월별 급여 이력 — 급여대장에서 직급/이름을 클릭했을 때, 선박이 바뀌었어도
  // 이 선원의 전체 승선 이력에 걸친 급여를 급여대장과 같은 형태(월별 행 + 상태)로 보여준다.
  // 급여대장과 동일하게 급여 구성항목/계약 수당/공제를 "기본급" 한 칸으로 뭉치지 않고
  // 항목명별로 모두 펼쳐서(allowance_by_name/deduction_by_name) 반환한다.
  async getCrewPayrollHistory(crewMemberId: string): Promise<CrewPayrollHistoryRow[]> {
    const { data, error } = await supabase
      .from('crew_payslips')
      .select('*, crew_payroll_periods!period_id(year_month, status, ships!ship_id(name)), ranks:rank_id(rank_code)')
      .eq('crew_member_id', crewMemberId)
      .order('created_at', { ascending: false });
    if (error) { console.error('Error fetching crew payroll history:', error); return []; }
    if (!data || data.length === 0) return [];

    const payslipIds = data.map(p => p.id);
    const embarkationRecordIds = [...new Set(data.map(p => p.embarkation_record_id).filter((v): v is string => !!v))];
    const [{ data: items }, { data: embarkRecords }] = await Promise.all([
      supabase.from('crew_payslip_items').select('*').in('payslip_id', payslipIds),
      embarkationRecordIds.length > 0
        ? supabase.from('crew_embarkation_records').select('id, embark_date, disembark_date').in('id', embarkationRecordIds)
        : Promise.resolve({ data: [] as { id: string; embark_date: string; disembark_date: string | null }[] }),
    ]);
    const itemsByPayslip = new Map<string, { category: string; source: string; name: string; amount: number; payment_type: string; payment_method: string | null }[]>();
    for (const it of items || []) {
      const arr = itemsByPayslip.get(it.payslip_id) || [];
      arr.push(it);
      itemsByPayslip.set(it.payslip_id, arr);
    }
    const embarkRecordById = new Map((embarkRecords || []).map(r => [r.id, r]));

    return data.map(p => {
      const period = p.crew_payroll_periods as { year_month?: string; status?: string; ships?: { name?: string } } | null;
      const rank = p.ranks as { rank_code?: string } | null;
      const embarkRecord = p.embarkation_record_id ? embarkRecordById.get(p.embarkation_record_id) : undefined;
      const pItems = itemsByPayslip.get(p.id) || [];
      const allowanceByName: Record<string, number> = {};
      const deductionByName: Record<string, number> = {};
      // 후불성 적립/지급(Accrued·Lump Sum) 항목은 별도 "후불성 적립 히스토리" 표에서 다루므로
      // 급여명세 히스토리(월별 급여대장 형태)에는 항목 열로 노출하지 않는다. payment_method=
      // 'owner_billed'인 계약 수당(재고용수당 등)도 상병수당과 동일한 취급으로 제외한다 —
      // 이미 net_amount/gross_amount(stored total_allowance 기준) 계산에도 안 들어가 있음.
      for (const item of pItems) {
        if (item.payment_type === 'deferred_accrual' || item.payment_type === 'deferred_payout') continue;
        if (item.category === 'earning') {
          if (item.source === 'contract' && item.payment_method === 'owner_billed') continue;
          allowanceByName[item.name] = (allowanceByName[item.name] || 0) + Number(item.amount);
        }
        if (item.category === 'deduction') deductionByName[item.name] = (deductionByName[item.name] || 0) + Number(item.amount);
      }
      return {
        payslip_id: p.id,
        period_id: p.period_id,
        year_month: period?.year_month || '',
        ship_name: period?.ships?.name || '',
        status: (period?.status as CrewPayrollPeriodStatus) || 'draft',
        rank_code: rank?.rank_code || '',
        rank_grade: p.rank_grade,
        period_start_date: p.period_start_date,
        period_end_date: p.period_end_date,
        days_served: p.days_served,
        days_in_month: p.days_in_month,
        allowance_by_name: allowanceByName,
        gross_amount: Number(p.base_amount) + Number(p.total_allowance),
        deduction_by_name: deductionByName,
        total_deduction: Number(p.total_deduction),
        total_owner_billed: Number(p.total_owner_billed),
        net_amount: Number(p.net_amount),
        actual_embark_date: embarkRecord?.embark_date,
        actual_disembark_date: embarkRecord?.disembark_date,
      };
    }).sort((a, b) => b.year_month.localeCompare(a.year_month));
  },

  // 후불성(deferred) 급여 항목 현황 — 그 달에 존재한 회차들의 명세서 항목 중
  // payment_type이 deferred_accrual/deferred_payout인 것만 모아, 회사 입장에서 선원별
  // 적립액/누적 잔액/그 달 지급액을 한눈에 본다.
  async getDeferredPayReport(
    yearMonth: string,
    ships: { id: string; name: string; owner_id?: string; owner_name?: string; fleet_id?: string; fleet_name?: string }[]
  ): Promise<CrewDeferredPayRow[]> {
    const shipIds = ships.map(s => s.id);
    if (shipIds.length === 0) return [];
    const shipById = new Map(ships.map(s => [s.id, s]));

    const { data: periods } = await supabase.from('crew_payroll_periods').select('id, ship_id').eq('year_month', yearMonth).in('ship_id', shipIds);
    if (!periods || periods.length === 0) return [];
    const shipByPeriod = new Map(periods.map(p => [p.id, p.ship_id]));
    const periodIds = periods.map(p => p.id);

    const { data: payslips } = await supabase
      .from('crew_payslips')
      .select('id, period_id, crew_member_id, embarkation_record_id, crew_members!crew_member_id(name, name_english), ranks:rank_id(rank_code)')
      .in('period_id', periodIds);
    if (!payslips || payslips.length === 0) return [];
    const payslipMetaById = new Map(payslips.map(p => [p.id, p]));
    const payslipIds = payslips.map(p => p.id);

    const embarkationIds = [...new Set(payslips.map(p => p.embarkation_record_id).filter((v): v is string => !!v))];
    const { data: embarkRecords } = embarkationIds.length > 0
      ? await supabase.from('crew_embarkation_records').select('id, embark_date, disembark_date').in('id', embarkationIds)
      : { data: [] as { id: string; embark_date: string; disembark_date: string | null }[] };
    const embarkById = new Map((embarkRecords || []).map(r => [r.id, r]));

    const { data: items } = await supabase
      .from('crew_payslip_items')
      .select('*')
      .in('payslip_id', payslipIds)
      .in('payment_type', ['deferred_accrual', 'deferred_payout']);
    if (!items || items.length === 0) return [];

    const rowsByKey = new Map<string, CrewDeferredPayRow>();
    for (const item of items) {
      const payslip = payslipMetaById.get(item.payslip_id);
      if (!payslip) continue;
      const shipId = shipByPeriod.get(payslip.period_id) || '';
      const ship = shipById.get(shipId);
      const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, '');
      const key = `${item.payslip_id}::${baseName}`;
      const crew = payslip.crew_members as { name?: string; name_english?: string } | null;
      const rank = payslip.ranks as { rank_code?: string } | null;
      const embark = payslip.embarkation_record_id ? embarkById.get(payslip.embarkation_record_id) : undefined;
      const disembarkThisMonth = embark?.disembark_date && embark.disembark_date.slice(0, 7) === yearMonth ? embark.disembark_date : null;
      const row = rowsByKey.get(key) || {
        payslip_id: item.payslip_id,
        crew_member_id: payslip.crew_member_id,
        crew_name: crew ? crewDisplayName(crew) : '',
        rank_code: rank?.rank_code || '',
        owner_id: ship?.owner_id,
        owner_name: ship?.owner_name,
        fleet_id: ship?.fleet_id,
        fleet_name: ship?.fleet_name,
        ship_id: shipId,
        ship_name: ship?.name || '',
        embark_date: embark?.embark_date || '',
        disembark_date: disembarkThisMonth,
        item_name: baseName,
        monthly_accrual: 0,
        accrued_to_date: 0,
        payout_this_month: 0,
      };
      if (item.payment_type === 'deferred_accrual') {
        row.monthly_accrual = Number(item.amount);
        row.accrued_to_date = Number(item.accrued_to_date ?? item.amount);
      } else if (item.payment_type === 'deferred_payout') {
        row.payout_this_month = Number(item.amount);
      }
      rowsByKey.set(key, row);
    }

    return [...rowsByKey.values()].sort((a, b) =>
      (a.owner_name || '').localeCompare(b.owner_name || '') || a.ship_name.localeCompare(b.ship_name) || a.crew_name.localeCompare(b.crew_name)
    );
  },

  // 선원 1명의 후불성 적립 히스토리 — 선박이 바뀐 이력까지 전부 포함해 월별로 모은다.
  // itemName을 지정하면 그 항목(예: "LP") 하나의 적립 이력만 필터링한다.
  async getCrewDeferredPayHistory(crewMemberId: string, itemName?: string): Promise<CrewDeferredPayHistoryRow[]> {
    const { data: payslips } = await supabase
      .from('crew_payslips')
      .select('id, period_id, crew_payroll_periods!period_id(year_month, status, ships!ship_id(name))')
      .eq('crew_member_id', crewMemberId);
    if (!payslips || payslips.length === 0) return [];
    const metaByPayslip = new Map(payslips.map(p => [p.id, p]));
    const payslipIds = payslips.map(p => p.id);

    const { data: items } = await supabase
      .from('crew_payslip_items')
      .select('*')
      .in('payslip_id', payslipIds)
      .in('payment_type', ['deferred_accrual', 'deferred_payout']);
    if (!items || items.length === 0) return [];

    const rowsByKey = new Map<string, CrewDeferredPayHistoryRow>();
    for (const item of items) {
      const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, '');
      if (itemName && baseName !== itemName) continue;
      const payslip = metaByPayslip.get(item.payslip_id);
      if (!payslip) continue;
      const period = payslip.crew_payroll_periods as { year_month?: string; status?: string; ships?: { name?: string } } | null;
      const key = `${item.payslip_id}::${baseName}`;
      const row = rowsByKey.get(key) || {
        period_id: payslip.period_id,
        year_month: period?.year_month || '',
        ship_name: period?.ships?.name || '',
        status: (period?.status as CrewPayrollPeriodStatus) || 'draft',
        item_name: baseName,
        monthly_accrual: 0,
        accrued_to_date: 0,
        payout_this_month: 0,
      };
      if (item.payment_type === 'deferred_accrual') {
        row.monthly_accrual = Number(item.amount);
        row.accrued_to_date = Number(item.accrued_to_date ?? item.amount);
      } else if (item.payment_type === 'deferred_payout') {
        row.payout_this_month = Number(item.amount);
      }
      rowsByKey.set(key, row);
    }

    return [...rowsByKey.values()].sort((a, b) => b.year_month.localeCompare(a.year_month) || a.item_name.localeCompare(b.item_name));
  },

  // 여러 선박(최대 200척)을 한 번에 생성 — 선박 수와 무관하게 고정된 소수 쿼리로 읽고,
  // 쓰기(명세서/항목 insert)만 선박당 2회씩 10~15척 단위로 병렬 처리한다.
  // 원자적 성공/실패가 아니라 선박별 결과 리스트를 반환 — 일부 선박은 그 달 승선자가
  // 없거나 이미 회차가 있어 건너뛰는 게 정상이다.
  async generatePayrollForShips(shipIds: string[], yearMonth: string, createdBy: string): Promise<GeneratePayrollResult> {
    const result: GeneratePayrollResult = { succeeded: [], skipped: [], failed: [] };
    if (shipIds.length === 0) return result;
    const { start, end } = monthRange(yearMonth);

    const { data: shipsRaw, error: shipsError } = await supabase.from('ships').select('id, fleet_id, owner_id').in('id', shipIds);
    if (shipsError) { shipIds.forEach(id => result.failed.push({ shipId: id, error: shipsError.message })); return result; }
    const ships = (shipsRaw || []).map(s => ({ id: String(s.id), fleet_id: s.fleet_id ? String(s.fleet_id) : null, owner_id: s.owner_id ? String(s.owner_id) : null }));

    // 선주별 급여 일할계산 기준(30일 고정/실제 일수) — 선주사 수정 화면에서 설정.
    const ownerIdsForBasis = [...new Set(ships.map(s => s.owner_id).filter((v): v is string => !!v))];
    const { data: ownersForBasisRaw } = ownerIdsForBasis.length > 0
      ? await supabase.from('companies').select('id, month_days_basis').in('id', ownerIdsForBasis)
      : { data: [] as { id: string; month_days_basis: '30' | 'actual' }[] };
    const daysBasisByOwnerId = new Map((ownersForBasisRaw || []).map(o => [String(o.id), o.month_days_basis]));

    const { data: existingPeriods } = await supabase
      .from('crew_payroll_periods').select('ship_id').eq('year_month', yearMonth).in('ship_id', shipIds);
    const existingShipIds = new Set((existingPeriods || []).map(p => p.ship_id));
    for (const id of existingShipIds) result.skipped.push({ shipId: id, reason: 'already_exists' });
    const targetShipIds = shipIds.filter(id => !existingShipIds.has(id));
    if (targetShipIds.length === 0) return result;

    const templateMap = await getEffectiveTemplateMapForShips(ships.filter(s => targetShipIds.includes(s.id)));

    const { data: recordsRaw, error: recError } = await supabase
      .from('crew_embarkation_records')
      .select('id, ship_id, crew_member_id, rank_id, rank_grade, embark_date, disembark_date, departure_date, return_date')
      .in('ship_id', targetShipIds)
      // 이 달과 조금이라도 겹칠 가능성이 있는 기록을 전부 가져온다 — 급여 계산 기준일이
      // 출국일/귀국일이라, 승선일/하선일만 보면 월 경계에 걸친 기록을 놓칠 수 있다.
      .or(`embark_date.lte.${end},departure_date.lte.${end}`)
      .or(`disembark_date.is.null,disembark_date.gte.${start},return_date.gte.${start}`);
    if (recError) { targetShipIds.forEach(id => result.failed.push({ shipId: id, error: recError.message })); return result; }
    // 승선 중이라도 관리자가 선원 목록에서 삭제(소프트삭제)한 선원은 그 이후 생성되는
    // 급여명세서에 나오면 안 된다.
    const rawRecords = (recordsRaw || []) as EmbarkRecord[];
    const candidateCrewIds = [...new Set(rawRecords.map(r => r.crew_member_id))];
    const { data: deletedCrewRaw } = candidateCrewIds.length > 0
      ? await supabase.from('crew_members').select('id').in('id', candidateCrewIds).not('deleted_at', 'is', null)
      : { data: [] as { id: string }[] };
    const deletedCrewIds = new Set((deletedCrewRaw || []).map(c => c.id));
    const records = rawRecords.filter(r => !deletedCrewIds.has(r.crew_member_id));

    const recordsByShip = new Map<string, EmbarkRecord[]>();
    for (const r of records) {
      const arr = recordsByShip.get(r.ship_id) || [];
      arr.push(r);
      recordsByShip.set(r.ship_id, arr);
    }
    const shipsWithRecords = targetShipIds.filter(id => (recordsByShip.get(id) || []).length > 0);
    for (const id of targetShipIds) {
      if (!recordsByShip.get(id)?.length) result.skipped.push({ shipId: id, reason: 'no_crew' });
    }
    if (shipsWithRecords.length === 0) return result;

    const rankIds = [...new Set(records.map(r => r.rank_id).filter((v): v is string => !!v))];
    const { data: ranks } = rankIds.length > 0 ? await supabase.from('ranks').select('id, name').in('id', rankIds) : { data: [] as { id: string; name: string }[] };
    const rankNameById = new Map((ranks || []).map(r => [r.id, r.name]));

    const crewMemberIds = [...new Set(records.map(r => r.crew_member_id))];
    const { data: contractsRaw } = crewMemberIds.length > 0
      ? await supabase.from('crew_contracts').select('id, crew_member_id, ship_id, start_date, end_date, payroll_basis').in('crew_member_id', crewMemberIds)
      : { data: [] as ContractRow[] };
    const contracts = (contractsRaw || []) as ContractRow[];
    const contractsByCrewMember = new Map<string, ContractRow[]>();
    for (const c of contracts) {
      const arr = contractsByCrewMember.get(c.crew_member_id) || [];
      arr.push(c);
      contractsByCrewMember.set(c.crew_member_id, arr);
    }

    const contractIds = [...new Set(contracts.map(c => c.id))];
    const { data: contractAllowancesRaw } = contractIds.length > 0
      ? await supabase.from('crew_contract_allowances').select('*').in('contract_id', contractIds)
      : { data: [] as (CrewContractAllowanceWithDetails & { allowance_item_id: string; contract_id: string })[] };
    const allowanceItemIds = [...new Set((contractAllowancesRaw || []).map(a => a.allowance_item_id))];
    const { data: allowanceItems } = allowanceItemIds.length > 0
      ? await supabase.from('allowance_items').select('id, name, description').in('id', allowanceItemIds)
      : { data: [] as { id: string; name: string; description?: string | null }[] };
    const allowanceItemList: { id: string; name: string; description?: string | null }[] = allowanceItems || [];
    const allowanceItemNameById = new Map(allowanceItemList.map(t => [t.id, t.name] as [string, string]));
    const allowanceItemDescById = new Map(allowanceItemList.map(t => [t.id, t.description] as [string, string | null | undefined]));
    const allowanceItemsByContractId = new Map<string, CrewContractAllowanceWithDetails[]>();
    for (const a of contractAllowancesRaw || []) {
      const arr = allowanceItemsByContractId.get(a.contract_id) || [];
      arr.push({ ...a, allowance_item_name: allowanceItemNameById.get(a.allowance_item_id) || '', allowance_item_description: allowanceItemDescById.get(a.allowance_item_id) || undefined });
      allowanceItemsByContractId.set(a.contract_id, arr);
    }

    const templateIds = [...new Set(Object.values(templateMap).filter((t): t is SalaryTemplate => !!t).map(t => t.id))];
    // PostgREST 기본 조회 상한(1000행)에 걸리지 않도록 다 받을 때까지 이어붙인다 — 여러 선박을
    // 한 번에 급여 생성할 때 관련 템플릿의 전체 항목 수가 1000행을 넘으면, 뒤로 밀린 템플릿(특히
    // 나중에 추가된 직급 행)이 통째로 누락되어 그 선원들 급여가 0으로 계산되는 사고가 있었다.
    const templateItemsRaw: { template_id: string; component_id: string; rank?: string; rank_grade?: string | null; amount: number }[] = [];
    if (templateIds.length > 0) {
      const PAGE_SIZE = 1000;
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data: page } = await supabase.from('salary_template_items').select('*').in('template_id', templateIds).order('id').range(from, from + PAGE_SIZE - 1);
        if (!page || page.length === 0) break;
        templateItemsRaw.push(...page);
        if (page.length < PAGE_SIZE) break;
      }
    }
    const { data: allComponents } = await supabase.from('salary_components').select('*');
    const componentById = new Map((allComponents || []).map(c => [String(c.id), c as { name: string; component_type: 'earning' | 'deduction'; payment_type: 'monthly' | 'deferred'; is_active: boolean; description?: string | null; skip_deduction_on_partial_month?: boolean; display_order: number }]));
    const templateItemsByTemplateId = new Map<string, TemplateItemWithComponent[]>();
    for (const item of templateItemsRaw || []) {
      const component = componentById.get(String(item.component_id));
      // 급여 구성항목이 개명/통합되며 예전 항목이 비활성화된 뒤에도 salary_template_items에는
      // 예전 component_id를 참조하는 행이 남아있을 수 있다 — 비활성 항목은 대체된 것이므로
      // 새 항목과 중복 계산되지 않도록 제외한다.
      if (!component || component.is_active === false) continue;
      const arr = templateItemsByTemplateId.get(String(item.template_id)) || [];
      arr.push({ rank: item.rank, rank_grade: item.rank_grade, amount: Number(item.amount), component });
      templateItemsByTemplateId.set(String(item.template_id), arr);
    }
    // 급여명세서 항목 순서는 "급여 구성항목" 관리 화면에서 정한 순서(display_order)를 그대로
    // 따라야 한다 — salary_template_items를 그냥 불러온 순서(사실상 임의)가 아니라.
    for (const arr of templateItemsByTemplateId.values()) {
      arr.sort((a, b) => a.component.display_order - b.component.display_order);
    }

    const CHUNK = 12;
    for (let i = 0; i < shipsWithRecords.length; i += CHUNK) {
      const chunk = shipsWithRecords.slice(i, i + CHUNK);
      await Promise.all(chunk.map(async shipId => {
        try {
          const template = templateMap[shipId];
          const templateItems = template ? (templateItemsByTemplateId.get(template.id) || []) : [];
          const shipRecords = recordsByShip.get(shipId) || [];
          const ownerId = ships.find(s => s.id === shipId)?.owner_id;
          const daysBasis: '30' | 'actual' = (ownerId && daysBasisByOwnerId.get(ownerId)) || 'actual';
          const built = buildShipPayslips({
            shipId, yearMonth, templateCurrency: template?.currency, templateItems,
            records: shipRecords, rankNameById, contractsByCrewMember, allowanceItemsByContractId, daysBasis,
          });

          const { data: period, error: periodError } = await supabase
            .from('crew_payroll_periods')
            .insert({ ship_id: shipId, year_month: yearMonth, currency: template?.currency || 'USD', created_by: createdBy })
            .select()
            .single();
          if (periodError || !period) throw periodError || new Error('회차 생성에 실패했습니다.');

          const { data: insertedPayslips, error: payslipError } = await supabase
            .from('crew_payslips')
            .insert(built.map(b => ({
              period_id: period.id,
              crew_member_id: b.crew_member_id,
              embarkation_record_id: b.embarkation_record_id,
              rank_id: b.rank_id,
              rank_grade: b.rank_grade,
              period_start_date: b.period_start_date,
              period_end_date: b.period_end_date,
              days_served: b.days_served,
              days_in_month: b.days_in_month,
              base_amount: b.base_amount,
              total_allowance: b.total_allowance,
              total_deduction: b.total_deduction,
              total_owner_billed: b.total_owner_billed,
              net_amount: b.net_amount,
              currency: b.currency,
            })))
            .select('id');
          if (payslipError || !insertedPayslips) throw payslipError || new Error('명세서 생성에 실패했습니다.');

          const itemRows = insertedPayslips.flatMap((p, idx) => built[idx].items.map(it => ({ ...it, payslip_id: p.id })));
          if (itemRows.length > 0) {
            const { error: itemError } = await supabase.from('crew_payslip_items').insert(itemRows);
            if (itemError) throw itemError;
          }

          result.succeeded.push({ shipId, periodId: period.id, payslipCount: built.length });
        } catch (e) {
          result.failed.push({ shipId, error: e instanceof Error ? e.message : String(e) });
        }
      }));
    }

    return result;
  },

  // 선박 1척 생성 — generatePayrollForShips([shipId])의 얇은 래퍼. 기존 단일 선박 UI가
  // 그대로 쓸 수 있도록 예외를 던지는 기존 동작을 유지한다.
  async createPayrollPeriod(shipId: string, yearMonth: string, createdBy: string): Promise<CrewPayrollPeriod> {
    const result: GeneratePayrollResult = await this.generatePayrollForShips([shipId], yearMonth, createdBy);
    if (result.succeeded.length > 0) {
      const period = await this.getPayrollPeriodById(result.succeeded[0].periodId);
      if (!period) throw new Error('회차 생성에 실패했습니다.');
      return period;
    }
    if (result.failed.length > 0) throw new Error(result.failed[0].error);
    if (result.skipped[0]?.reason === 'already_exists') throw new Error('이미 그 달 회차가 존재합니다.');
    throw new Error('그 달에 이 선박에 승선 기록이 있는 선원이 없습니다.');
  },

  // draft 회차를 지우고(명세서/항목은 CASCADE로 함께 삭제) 같은 조건으로 다시 생성한다.
  async regeneratePayrollPeriod(periodId: string, createdBy: string): Promise<CrewPayrollPeriod> {
    const period = await this.getPayrollPeriodById(periodId);
    if (!period) throw new Error('회차를 찾을 수 없습니다.');
    if (period.status !== 'draft') throw new Error('임시저장 상태의 회차만 다시 생성할 수 있습니다.');
    const { error } = await supabase.from('crew_payroll_periods').delete().eq('id', periodId);
    if (error) throw error;
    return this.createPayrollPeriod(period.ship_id, period.year_month, createdBy);
  },

  async deletePayrollPeriod(periodId: string): Promise<void> {
    const period = await this.getPayrollPeriodById(periodId);
    if (!period) return;
    if (period.status !== 'draft') throw new Error('임시저장 상태의 회차만 삭제할 수 있습니다.');
    const { error } = await supabase.from('crew_payroll_periods').delete().eq('id', periodId);
    if (error) throw error;
  },

  // 대시보드의 선박 다건 선택 "무효화" 전용 — 상태(draft/pending_approval/confirmed)를
  // 가리지 않고 강제로 삭제한다. 확정 회차가 섞여 있어도 여기까지 왔다는 건 화면에서
  // 이미 사용자에게 경고/확인을 받았다는 뜻이라 별도 상태 체크를 하지 않는다.
  async invalidatePayrollPeriods(periodIds: string[]): Promise<void> {
    if (periodIds.length === 0) return;
    const { error } = await supabase.from('crew_payroll_periods').delete().in('id', periodIds);
    if (error) throw error;
  },

  // 결재 없이 draft 회차를 바로 확정 처리한다 — 지출결의서 상신(submitPayrollForApproval)은
  // 선택적 부가 기능일 뿐, 실사용에서는 청구서 발송 후 이 함수로 월을 마감한다.
  async confirmPayrollPeriod(periodId: string, confirmedBy: string): Promise<void> {
    const period = await this.getPayrollPeriodById(periodId);
    if (!period) throw new Error('회차를 찾을 수 없습니다.');
    if (period.status !== 'draft') throw new Error('임시저장 상태의 회차만 확정할 수 있습니다.');
    const { error } = await supabase
      .from('crew_payroll_periods')
      .update({ status: 'confirmed', confirmed_at: new Date().toISOString(), confirmed_by: confirmedBy, updated_at: new Date().toISOString() })
      .eq('id', periodId);
    if (error) throw error;
  },

  async getPayslipsForPeriod(periodId: string): Promise<CrewPayslipWithDetails[]> {
    const { data, error } = await supabase
      .from('crew_payslips')
      .select('*, crew_members!crew_member_id(name, name_english, nationality), ranks:rank_id(name, rank_code)')
      .eq('period_id', periodId)
      .order('created_at');
    if (error) { console.error('Error fetching crew payslips:', error); return []; }
    if (!data || data.length === 0) return [];

    const payslipIds = data.map(p => p.id);
    const [{ data: items }, { data: embarkRecords }, { data: periodRow }] = await Promise.all([
      supabase.from('crew_payslip_items').select('*').in('payslip_id', payslipIds).order('display_order'),
      (() => {
        const embarkationRecordIds = [...new Set(data.map(p => p.embarkation_record_id).filter((v): v is string => !!v))];
        return embarkationRecordIds.length > 0
          ? supabase.from('crew_embarkation_records').select('id, embark_date, disembark_date').in('id', embarkationRecordIds)
          : Promise.resolve({ data: [] as { id: string; embark_date: string; disembark_date: string | null }[] });
      })(),
      // 각 명세서가 그 달(yearMonth)을 정확히 알아야 환율/상병급여처럼 그 달 데이터를 따로
      // 조회하는 로직이 안전하게 동작한다 — period_year_month가 비어있으면 호출부가
      // created_at(명세서 생성일, 실제 급여월과 다를 수 있음)으로 잘못 폴백하는 버그가 있었다
      // (사용자 발견, 2026-12-10 — "green one 3항사의 11월 급여에 왜 sick pay가 있는가").
      supabase.from('crew_payroll_periods').select('year_month, status').eq('id', periodId).maybeSingle(),
    ]);
    const itemsByPayslip = new Map<string, CrewPayslipItem[]>();
    for (const it of (items || [])) {
      const arr = itemsByPayslip.get(it.payslip_id) || [];
      arr.push(it);
      itemsByPayslip.set(it.payslip_id, arr);
    }
    const embarkRecordById = new Map((embarkRecords || []).map(r => [r.id, r]));

    const result = data.map(p => {
      const crew = p.crew_members as { name?: string; name_english?: string; nationality?: string } | null;
      const rank = p.ranks as { name?: string; rank_code?: string } | null;
      const embarkRecord = p.embarkation_record_id ? embarkRecordById.get(p.embarkation_record_id) : undefined;
      return {
        ...p,
        crew_name: crew ? crewDisplayName(crew) : '',
        nationality: crew?.nationality,
        rank_name: rank?.name || '',
        rank_code: rank?.rank_code || '',
        items: itemsByPayslip.get(p.id) || [],
        actual_embark_date: embarkRecord?.embark_date,
        actual_disembark_date: embarkRecord?.disembark_date,
        period_year_month: periodRow?.year_month,
        period_status: periodRow?.status as CrewPayslipWithDetails['period_status'],
      } as CrewPayslipWithDetails;
    });

    // 급여대장 화면/프린트/엑셀이 전부 이 함수 결과를 그대로 나열하므로, 여기서 한 번만
    // 직급관리 순서(부서→display_order, 동일 직급이면 이름순)로 정렬해두면 어디서든 일치한다.
    const ranks = await getRanks();
    const rankOrderIndex = new Map(ranks.map((r, i) => [r.id, i]));
    return result.sort((a, b) => {
      const ai = a.rank_id ? rankOrderIndex.get(a.rank_id) ?? ranks.length : ranks.length;
      const bi = b.rank_id ? rankOrderIndex.get(b.rank_id) ?? ranks.length : ranks.length;
      return ai - bi || a.crew_name.localeCompare(b.crew_name);
    });
  },

  // 급여명세서 생성 자체는 계약 상태를 보지 않고 승선기록만 보고 돌아가서(buildShipPayslips),
  // 선원이 "승선 선원" 목록에는 있지만 최초 계약이 아직 결재 승인되지 않은 경우도 조용히
  // 급여가 생성된다 — 수당 등 조건이 확정 안 된 채로. 담당자가 급여대장에서 바로 알아차릴 수
  // 있게, 그 달에 승선 중인데 유효한(결재 승인된) 계약이 없는 선원을 찾아준다(사용자 요청
  // 2026-12-04). 계약 매칭 로직은 buildShipPayslips의 candidateContracts와 동일(ship_id 일치 +
  // start_date<=embark_date<=end_date, 가장 늦은 시작일 우선).
  async getCrewWithUnconfirmedContract(shipId: string, yearMonth: string): Promise<UnconfirmedContractCrewRow[]> {
    const { start, end } = monthRange(yearMonth);
    const { data: recordsRaw } = await supabase
      .from('crew_embarkation_records')
      .select('crew_member_id, embark_date, rank_id, crew_members!crew_member_id(name, name_english), ranks:rank_id(name, rank_code)')
      .eq('ship_id', shipId)
      .lte('embark_date', end)
      .or(`disembark_date.is.null,disembark_date.gte.${start}`);
    const records = recordsRaw || [];
    if (records.length === 0) return [];

    const crewMemberIds = [...new Set(records.map(r => r.crew_member_id))];
    const { data: contractsRaw } = await supabase
      .from('crew_contracts')
      .select('crew_member_id, ship_id, start_date, end_date, status')
      .in('crew_member_id', crewMemberIds)
      .eq('ship_id', shipId);
    const contracts = contractsRaw || [];

    const result: UnconfirmedContractCrewRow[] = [];
    for (const r of records) {
      const candidates = contracts
        .filter(c => c.crew_member_id === r.crew_member_id && c.start_date <= r.embark_date && c.end_date >= r.embark_date)
        .sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
      const contract = candidates[0];
      // 'draft'(결재대기)만 진짜 미승인 상태다 — active/completed/terminated/renewed는 전부
      // 한 번이라도 정식 승인된 뒤에만 도달하는 상태라, 예를 들어 상병 등으로 이미 정상
      // 하선 처리되어 계약이 'completed'로 종결된 선원까지 "계약 미승인"으로 잘못 잡히는
      // 문제가 있었다(2026-12-09, 사용자 확인).
      if (contract && contract.status !== 'draft') continue;

      const crew = r.crew_members as { name?: string; name_english?: string } | null;
      const rank = r.ranks as { name?: string; rank_code?: string } | null;
      result.push({
        crew_member_id: r.crew_member_id,
        crew_name: crew ? crewDisplayName(crew) : '',
        rank_label: rank ? `${rank.rank_code} (${rank.name})` : '',
        embark_date: r.embark_date,
        reason: contract ? 'not_approved' : 'no_contract',
      });
    }
    return result;
  },

  async getPayslipById(id: string): Promise<(CrewPayslipWithDetails & { ship_name: string }) | null> {
    const { data, error } = await supabase
      .from('crew_payslips')
      .select('*, crew_members!crew_member_id(name, name_english, nationality), ranks:rank_id(name, rank_code), crew_payroll_periods!period_id(year_month, status, ships!ship_id(name))')
      .eq('id', id)
      .single();
    if (error || !data) { console.error('Error fetching crew payslip:', error); return null; }

    const { data: items } = await supabase.from('crew_payslip_items').select('*').eq('payslip_id', id).order('display_order');

    const crew = data.crew_members as { name?: string; name_english?: string; nationality?: string } | null;
    const rank = data.ranks as { name?: string; rank_code?: string } | null;
    const period = data.crew_payroll_periods as { year_month?: string; status?: string; ships?: { name?: string } } | null;

    return {
      ...data,
      crew_name: crew ? crewDisplayName(crew) : '',
      nationality: crew?.nationality,
      rank_name: rank?.name || '',
      rank_code: rank?.rank_code || '',
      items: items || [],
      period_year_month: period?.year_month,
      period_status: period?.status as CrewPayslipWithDetails['period_status'],
      ship_name: period?.ships?.name || '',
    } as CrewPayslipWithDetails & { ship_name: string };
  },

  // 명세서 항목 하나를 수동으로 조정(draft 상태에서만) — 조정 후 그 명세서의 합계도 다시 계산한다.
  async updatePayslipItemAmount(itemId: string, amount: number): Promise<void> {
    const { data: item, error: itemError } = await supabase.from('crew_payslip_items').select('*').eq('id', itemId).single();
    if (itemError || !item) throw itemError || new Error('항목을 찾을 수 없습니다.');

    const { error: updateError } = await supabase.from('crew_payslip_items').update({ amount }).eq('id', itemId);
    if (updateError) throw updateError;

    const { data: allItems, error: allItemsError } = await supabase.from('crew_payslip_items').select('*').eq('payslip_id', item.payslip_id);
    if (allItemsError || !allItems) throw allItemsError || new Error('항목 조회 실패');

    const baseAmount = allItems.filter(i => i.source === 'template' && i.category === 'earning' && i.payment_type !== 'deferred_accrual' && i.payment_type !== 'deferred_payout').reduce((s, i) => s + Number(i.amount), 0);
    const allowanceAmount = allItems.filter(i => i.category === 'earning' && i.source === 'contract' && i.payment_method !== 'owner_billed').reduce((s, i) => s + Number(i.amount), 0);
    const ownerBilledAmount = allItems.filter(i => i.category === 'earning' && i.source === 'contract' && i.payment_method === 'owner_billed').reduce((s, i) => s + Number(i.amount), 0);
    const deductionAmount = allItems.filter(i => i.category === 'deduction').reduce((s, i) => s + Number(i.amount), 0);
    const netAmount = baseAmount + allowanceAmount - deductionAmount;

    const { error: payslipError } = await supabase
      .from('crew_payslips')
      .update({ base_amount: baseAmount, total_allowance: allowanceAmount, total_deduction: deductionAmount, total_owner_billed: ownerBilledAmount, net_amount: netAmount, updated_at: new Date().toISOString() })
      .eq('id', item.payslip_id);
    if (payslipError) throw payslipError;
  },

  async getPayrollLedgerForPeriod(periodId: string): Promise<CrewPayrollLedgerData | null> {
    const period = await this.getPayrollPeriodById(periodId);
    if (!period) return null;

    const { data: ship } = await supabase.from('ships').select('name, owner_id, fleet_id').eq('id', period.ship_id).single();
    const [{ data: owner }, { data: fleet }, template, components, ranks] = await Promise.all([
      ship?.owner_id ? supabase.from('companies').select('name').eq('id', ship.owner_id).single() : Promise.resolve({ data: null as { name: string } | null }),
      ship?.fleet_id ? supabase.from('fleets').select('name').eq('id', ship.fleet_id).single() : Promise.resolve({ data: null as { name: string } | null }),
      getEffectiveTemplateForShip(period.ship_id),
      getSalaryComponents(),
      getRanks(),
    ]);
    const templateMatrix = template ? buildSalaryTemplateMatrix(template, components, ranks) : undefined;

    // 급여대장은 선박에 승선한 선원 전원의 급여세목(BW/OT/OA/LP 등 급여 구성항목 +
    // 계약별 수당)을 항목명별 열로 모두 펼쳐 보여준다 — 급여 구성항목을 "기본급" 한 칸으로
    // 뭉치지 않고, 계약 수당과 동일하게 항목별로 나열한다(items는 display_order로 정렬되어
    // 있어 급여 구성항목이 계약 수당보다 항상 앞선 열에 온다).
    const payslips: CrewPayslipWithDetails[] = await this.getPayslipsForPeriod(periodId);
    const templateColumns: string[] = [];
    const contractAllowanceColumns: string[] = [];
    const deductionColumns: string[] = [];
    // 후불성 항목은 부분월에 "정상 어닝"(예: BW) + "공제 X (Deferred)" 쌍으로 나타나
    // Total Earnings/Deductions 양쪽에 그 관계가 투명하게 보이게 한다(net_amount에는 서로
    // 상쇄돼 영향 없음). 내부 추적 전용인 "X (Accrued)"(deferred_accrual)와 하선월 일괄지급
    // Lump Sum(deferred_payout, 누적 적립액과 같은 값)은 급여대장 열에서 뺀다(net_amount
    // 계산에는 그대로 포함되어 있음, 개인 급여명세서에서만 확인 가능).
    // earning 항목은 발생 근거(급여표 vs 계약)로 나눠 별도 열 그룹으로 보여준다(2026-12-08).
    // payment_method='owner_billed'인 계약 수당(재고용수당 등)은 이 선원에게 이 급여대장을
    // 통해 지급되는 돈이 아니라 선주에게 별도로 청구되는 항목(net_amount 계산에도 포함되지
    // 않음) — 상병수당과 똑같이 급여대장이 아니라 관리비 청구서 쪽에서 다뤄야 하므로 급여대장
    // 열 목록/금액 양쪽에서 완전히 제외한다.
    for (const p of payslips) {
      for (const item of p.items) {
        if (item.payment_type === 'deferred_payout' || item.payment_type === 'deferred_accrual') continue;
        if (item.category === 'earning') {
          if (item.source === 'contract') {
            if (item.payment_method === 'owner_billed') continue;
            if (!contractAllowanceColumns.includes(item.name)) contractAllowanceColumns.push(item.name);
          } else if (!templateColumns.includes(item.name)) templateColumns.push(item.name);
        }
        if (item.category === 'deduction' && !deductionColumns.includes(item.name)) deductionColumns.push(item.name);
      }
    }

    const rows = payslips.map(p => {
      const allowanceByName: Record<string, number> = {};
      const deductionByName: Record<string, number> = {};
      for (const item of p.items) {
        if (item.payment_type === 'deferred_payout' || item.payment_type === 'deferred_accrual') continue;
        if (item.category === 'earning') {
          if (item.source === 'contract' && item.payment_method === 'owner_billed') continue;
          allowanceByName[item.name] = (allowanceByName[item.name] || 0) + item.amount;
        }
        if (item.category === 'deduction') deductionByName[item.name] = (deductionByName[item.name] || 0) + item.amount;
      }
      return {
        crew_member_id: p.crew_member_id,
        crew_name: p.crew_name,
        rank_code: p.rank_code,
        rank_grade: p.rank_grade,
        period_start_date: p.period_start_date,
        period_end_date: p.period_end_date,
        days_served: p.days_served,
        days_in_month: p.days_in_month,
        base_amount: p.base_amount,
        allowance_by_name: allowanceByName,
        gross_amount: p.base_amount + p.total_allowance,
        deduction_by_name: deductionByName,
        total_deduction: p.total_deduction,
        net_amount: p.net_amount,
        owner_billed_amount: p.total_owner_billed,
      };
    });

    return {
      period,
      ship_name: ship?.name || '',
      owner_name: owner?.name,
      fleet_name: fleet?.name,
      template_name: template?.name,
      template_matrix: templateMatrix,
      template_columns: templateColumns,
      contract_allowance_columns: contractAllowanceColumns,
      deduction_columns: deductionColumns,
      rows,
    };
  },

  // 직원 급여관리의 submitPayrollExpenseReport와 동일한 패턴 — 급여대장 엑셀을 첨부해
  // 지출결의서로 상신하고, 승인/반려 결과는 approval-document.service.ts의
  // applyReferenceSideEffect(reference_type='crew_payroll_period')가 회차 상태에 반영한다.
  // 실사용에서는 결재 없이 confirmPayrollPeriod로 바로 확정하는 게 주 흐름이고, 이 상신은
  // 내부 결재 기록이 필요한 경우를 위한 부가 기능이다.
  async submitPayrollForApproval(periodId: string, submittedByUserId: string): Promise<void> {
    const period = await this.getPayrollPeriodById(periodId);
    if (!period) throw new Error('회차를 찾을 수 없습니다.');
    if (period.status !== 'draft') throw new Error('임시저장 상태의 회차만 상신할 수 있습니다.');

    const ledger = await this.getPayrollLedgerForPeriod(periodId);
    if (!ledger || ledger.rows.length === 0) throw new Error('명세서가 없습니다.');

    const [{ data: docType, error: docTypeError }, company, members] = await Promise.all([
      supabase.from('approval_document_types').select('id').eq('code', 'expense_report').maybeSingle(),
      getCompanyInfo().catch(() => null),
      orgChartService.getOrgMembers(),
    ]);
    if (docTypeError) throw docTypeError;
    if (!docType) throw new Error('지출결의서 문서유형을 찾을 수 없습니다. 문서유형 관리에서 확인해주세요.');

    const submitter = members.find(m => m.id === submittedByUserId);
    const orgUnitId = submitter?.org_unit_ids?.[0];
    if (!orgUnitId) throw new Error('소속 부서가 없어 결재라인을 구성할 수 없습니다.');

    const totalGross = ledger.rows.reduce((s, r) => s + r.gross_amount, 0);
    const totalDeduction = ledger.rows.reduce((s, r) => s + r.total_deduction, 0);
    const totalNet = ledger.rows.reduce((s, r) => s + r.net_amount, 0);
    const titleParts = [ledger.owner_name, ledger.fleet_name, ledger.ship_name].filter(Boolean).join(' > ');
    const content = [
      `${titleParts} ${period.year_month} 선원 급여 지출결의서`,
      `대상 인원: ${ledger.rows.length}명`,
      `급여 합계: ${totalGross.toLocaleString('ko-KR')} ${period.currency}`,
      `공제 합계: ${totalDeduction.toLocaleString('ko-KR')} ${period.currency}`,
      `실지급액 합계: ${totalNet.toLocaleString('ko-KR')} ${period.currency}`,
      '',
      '상세 내역은 첨부된 급여대장을 참고해주세요.',
    ].join('\n');

    const workbook = buildCrewPayrollLedgerWorkbook(ledger);
    const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const path = `approval-documents/${Date.now()}_${Math.random().toString(36).substring(7)}.xlsx`;
    const { error: uploadError } = await supabase.storage.from('documents').upload(path, blob);
    if (uploadError) throw uploadError;

    const doc = await approvalDocumentService.createDocument({
      document_type_id: docType.id,
      title: `${titleParts} ${period.year_month} 선원 급여 지출결의서`,
      content,
      form_data: {
        expense_date: period.payment_date || new Date().toISOString().split('T')[0],
        expense_category: '선원 급여',
        purpose: `${titleParts} ${period.year_month} 선원 급여 지급 (${ledger.rows.length}명)`,
        amount: totalGross,
        vendor: `${ledger.ship_name} 선원 급여계좌 일괄이체`,
        notes: content,
      },
      attachments: [{ name: `${ledger.ship_name}_${period.year_month}_급여대장.xlsx`, path, size: blob.size, type: blob.type }],
      org_unit_id: orgUnitId,
      created_by: submittedByUserId,
      reference_type: 'crew_payroll_period',
      reference_id: periodId,
    });

    const { error: updateError } = await supabase
      .from('crew_payroll_periods')
      .update({ status: 'pending_approval', approval_document_id: doc.id, updated_at: new Date().toISOString() })
      .eq('id', periodId);
    if (updateError) throw updateError;
  },
};
