import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/store';
import { sickPayService } from '@/services/sick-pay.service';
import { exchangeRateService } from '@/services/exchange-rate.service';
import { allowanceService } from '@/services/allowance.service';

function monthRange(yearMonth: string): { start: string; end: string } {
  const [y, m] = yearMonth.split('-').map(Number);
  const end = new Date(y, m, 0).getDate();
  return { start: `${yearMonth}-01`, end: `${yearMonth}-${String(end).padStart(2, '0')}` };
}

function daysBetweenInclusive(startDate: string, endDate: string): number {
  const a = new Date(`${startDate}T00:00:00Z`).getTime();
  const b = new Date(`${endDate}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000) + 1;
}

function addDays(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// 승진 반영 — 발령(crew_dispatch_orders, status='executed')의 effective_date가 이 선원의
// 그 달 승선 구간 안에 있으면, 1행을 구직급 "하선"행 + 신직급 "승선"행으로 나누고 금액을
// 날짜 비중으로 일할 분배한다. crew_dispatch_orders가 현재 운영 DB에 0건이라 실 데이터로
// 검증된 적은 없음 — 실제 승진 케이스가 생기면 한 번 더 확인 필요.
function splitRowForPromotion(
  row: ManagementFeeInvoiceCrewSalaryRow,
  dispatch: { new_rank_id: string | null; new_grade: string | null; effective_date: string },
  rankById: Map<string, { id: string; name: string; rank_code: string }>,
  monthStart: string,
  monthEnd: string,
): ManagementFeeInvoiceCrewSalaryRow[] {
  const rowStart = row.embark_date || monthStart;
  const rowEnd = row.disembark_date || monthEnd;
  if (dispatch.effective_date <= rowStart || dispatch.effective_date > rowEnd) return [row];

  const totalDays = daysBetweenInclusive(rowStart, rowEnd);
  if (totalDays <= 0) return [row];
  const daysBefore = daysBetweenInclusive(rowStart, addDays(dispatch.effective_date, -1));
  const daysAfter = totalDays - daysBefore;
  if (daysBefore <= 0 || daysAfter <= 0) return [row];
  const ratioBefore = daysBefore / totalDays;
  const ratioAfter = daysAfter / totalDays;

  const prorate = (ratio: number): ManagementFeeInvoiceCrewSalaryRow => ({
    ...row,
    salary_days: Math.round(row.salary_days * ratio),
    agency_calc_days: Math.round(row.agency_calc_days * ratio),
    bw: row.bw * ratio, ot: row.ot * ratio, oa: row.oa * ratio, fsa: row.fsa * ratio,
    lp: row.lp * ratio, sa: row.sa * ratio, ccb: row.ccb * ratio, fksu: row.fksu * ratio,
    total_wage: row.total_wage * ratio, obp: row.obp * ratio, reemployment: row.reemployment * ratio,
    agency_fee: row.agency_fee * ratio, kpi: row.kpi * ratio, sd_fee: row.sd_fee * ratio,
    dispatch_fee: row.dispatch_fee * ratio, comms_fee: row.comms_fee * ratio, sick_pay: row.sick_pay * ratio,
  });

  const newRank = dispatch.new_rank_id ? rankById.get(dispatch.new_rank_id) : null;

  const oldRow = prorate(ratioBefore);
  oldRow.disembark_date = addDays(dispatch.effective_date, -1);
  oldRow.on_off_flag = 'OFF';
  oldRow.remark = [row.remark, '승진(하선)'].filter(Boolean).join(' ');

  const newRow = prorate(ratioAfter);
  newRow.embark_date = dispatch.effective_date;
  newRow.on_off_flag = 'ON';
  newRow.rank_label = newRank ? `${newRank.rank_code}${dispatch.new_grade ? `(${dispatch.new_grade})` : ''}` : row.rank_label;
  newRow.remark = '승진(재승선)';

  return [oldRow, newRow];
}

export interface ManagementFeeInvoiceSettings {
  id: string;
  owner_id: string;
  year_month: string;
  doc_number: string;
  exchange_rate: number; // 발행 시점에 실제 적용된 KRW 환율 스냅샷 (수기 입력 아님)
  usd_bank_account_id: string | null;
  krw_bank_account_id: string | null;
  status: 'draft' | 'issued';
  issued_at?: string | null;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface ManagementFeeInvoiceListRow extends ManagementFeeInvoiceSettings {
  owner_name: string;
}

// "급여&수당" 탭(사용자 요청 2026-12-07) — KSS Line 실제 청구서 엑셀의 "급여&수당" 시트를
// 그대로 재현한다. payroll_gross_minus_obp/sick_pay_total은 선박 전체 합계라 선원별 내역이
// 안 보이므로, 선원(승선기록) 1건당 1행(승진 시 2행)으로 따로 둔다.
export interface ManagementFeeInvoiceCrewSalaryRow {
  crew_member_id: string;
  ship_name: string;
  owner_employee_number: string;
  passport_number: string;
  rank_label: string; // "1/E(C)" — rank_code + (등급)
  crew_name: string;
  embark_date: string; // 이 달에 속한 것만, 없으면 ''
  disembark_date: string;
  on_off_flag: 'ON' | 'OFF' | '';
  salary_days: number;
  agency_calc_days: number;
  bw: number;
  ot: number;
  oa: number;
  fsa: number;
  lp: number;
  sa: number;
  ccb: number;
  fksu: number;
  total_wage: number; // 선주 청구 급여(OBP/FKSU 공제 후, 재고용수당 제외) — bw+ot+oa+fsa+lp+sa+ccb 등 전체 earning 합 - fksu
  obp: number;
  reemployment: number;
  agency_fee: number;
  kpi: number;
  sd_fee: number;
  dispatch_fee: number;
  comms_fee: number;
  remark: string;
  fleet_group: string;
  nationality: string;
  sick_pay: number;
}

export interface ManagementFeeInvoiceShipData {
  ship_id: string;
  ship_name: string;
  fleet_group: string; // "선대구분" 시트용 — 승선 선원이 없는 달에도 항상 채워져야 하므로 crew_salary_rows와 별도로 둔다
  period_id: string | null; // null = 이 달 관리비 계산이 아직 안 된 선박
  crew_count: number;
  payroll_gross_minus_obp: number;
  sick_pay_total: number;
  reemployment_allowance_total: number;
  crew_salary_rows: ManagementFeeInvoiceCrewSalaryRow[];
  fee_item_totals: Record<string, number>; // 청구항목명 -> USD 청구 금액 (monthly/one_time, 상한 반영됨, 비USD는 환산됨)
  actual_cost_totals: Record<string, number>; // 청구항목명 -> USD 청구 금액 (실비 건별 기록 합계)
  usd_total: number; // 외화(USD) 청구액
  vat_base_usd: number; // 부가세 과세 대상 항목의 USD 합계
  krw_total: number; // 원화(KRW) 청구액 = 부가세. usd_total을 환율로 단순 환산한 값이 아니다 —
  // 실제 KSS 샘플 청구서로 검증한 결과, 청구서의 "원화" 열은 부가세 과세 대상 항목(대리점비 등
  // 관리비성 항목)의 USD 합계만 그 달 KRW 환율로 환산해 10%를 부과한 금액이며, 선박마다
  // 원화/외화 비율이 제각각인 것도 이 때문이다(선박마다 부가세 대상 비중이 다름).
  warnings: string[]; // 환율 미등록으로 환산하지 못한 항목 등
}

export interface ManagementFeeInvoiceData {
  owner_id: string;
  owner_name: string;
  year_month: string;
  krw_rate_to_usd: number | null; // 이 달 적용된 KRW 환율(없으면 null — 청구서 작성 차단 대상)
  ships: ManagementFeeInvoiceShipData[];
  ships_missing_calc: { ship_id: string; ship_name: string }[]; // 관리비 계산이 아직 없는 선박
  grand_total_usd: number;
  grand_total_krw: number; // = 부가세 총합계
}

async function getNextDocNumber(yearMonth: string): Promise<string> {
  const { count } = await supabase
    .from('management_fee_invoices')
    .select('id', { count: 'exact', head: true })
    .eq('year_month', yearMonth);
  const seq = (count || 0) + 1;
  return `INK-${yearMonth.replace('-', '')}-${String(seq).padStart(3, '0')}`;
}

export const managementFeeInvoiceService = {
  async getInvoiceSettings(ownerId: string, yearMonth: string): Promise<ManagementFeeInvoiceSettings | null> {
    const { data, error } = await supabase
      .from('management_fee_invoices')
      .select('*')
      .eq('owner_id', ownerId)
      .eq('year_month', yearMonth)
      .maybeSingle();
    if (error) { console.error('Error fetching management fee invoice settings:', error); return null; }
    return data;
  },

  // 그 선주 소속 선박 중 이 달에 관리비 계산 회차가 하나라도 있는지 — 없으면 청구서 자체를
  // 새로 만들 근거가 없다(청구서 금액은 그 계산 결과에서 매번 다시 뽑아오는 구조이므로).
  async hasAnyManagementFeeCalc(ownerId: string, yearMonth: string): Promise<boolean> {
    const { data: shipsRaw } = await supabase.from('ships').select('id').eq('owner_id', ownerId);
    const shipIds = (shipsRaw || []).map(s => String(s.id));
    if (shipIds.length === 0) return false;
    const { count } = await supabase
      .from('management_fee_periods')
      .select('id', { count: 'exact', head: true })
      .eq('year_month', yearMonth)
      .in('ship_id', shipIds);
    return (count || 0) > 0;
  },

  // 그 선주+월 조합의 청구서 임시저장 행을 가져오거나, 없으면 문서번호를 자동 채번해 새로 만든다.
  // 문서번호는 여기서 딱 한 번만 발급되고 이후 절대 재채번하지 않는다. 관리비 계산이 하나도
  // 안 된 선주+월은 애초에 새 청구서를 만들 수 없다(근거 없는 빈 청구서가 남는 걸 막기 위함).
  async getOrCreateDraftInvoice(ownerId: string, yearMonth: string): Promise<ManagementFeeInvoiceSettings | null> {
    const existing = await this.getInvoiceSettings(ownerId, yearMonth);
    if (existing) return existing;

    if (!(await this.hasAnyManagementFeeCalc(ownerId, yearMonth))) return null;

    const currentUser = await getCurrentUser();
    const docNumber = await getNextDocNumber(yearMonth);
    const { data, error } = await supabase
      .from('management_fee_invoices')
      .insert([{
        owner_id: ownerId,
        year_month: yearMonth,
        doc_number: docNumber,
        exchange_rate: 0,
        usd_bank_account_id: null,
        krw_bank_account_id: null,
        status: 'draft',
        created_by: currentUser?.id,
      }])
      .select()
      .single();
    if (error) { console.error('Error creating draft management fee invoice:', error); return null; }
    return data;
  },

  // 그 선주가 가장 최근에 청구서에 지정했던 외화/원화 계좌를 찾는다(월이 달라도 상관없이
  // 최신순으로 계좌가 채워진 청구서를 찾음) — 청구서 작성 화면에서 선주별 계좌 입력란의
  // 기본값으로 쓰기 위함. 한 번 지정해두면 이후 그 선주 청구서를 새로 만들 때마다 자동으로
  // 이어서 채워지고, 매번 다시 고를 필요는 없다(그래도 그때그때 바꿀 수는 있음).
  async getLatestBankAccounts(ownerId: string): Promise<{ usd_bank_account_id: string | null; krw_bank_account_id: string | null }> {
    const { data } = await supabase
      .from('management_fee_invoices')
      .select('usd_bank_account_id, krw_bank_account_id')
      .eq('owner_id', ownerId)
      .or('usd_bank_account_id.not.is.null,krw_bank_account_id.not.is.null')
      .order('year_month', { ascending: false })
      .limit(1)
      .maybeSingle();
    return { usd_bank_account_id: data?.usd_bank_account_id ?? null, krw_bank_account_id: data?.krw_bank_account_id ?? null };
  },

  // 임시저장 — 문서번호/상태는 건드리지 않고 계좌 선택 등 편집 가능한 필드만 갱신한다.
  async updateInvoiceSettings(id: string, updates: { usd_bank_account_id?: string | null; krw_bank_account_id?: string | null }): Promise<ManagementFeeInvoiceSettings | null> {
    const { data, error } = await supabase
      .from('management_fee_invoices')
      .update(updates)
      .eq('id', id)
      .select()
      .single();
    if (error) { console.error('Error updating management fee invoice settings:', error); return null; }
    return data;
  },

  // 엑셀 다운로드에 성공한 뒤 호출 — 그 시점에 실제 적용된 KRW 환율을 스냅샷으로 남기고 발행 처리한다.
  async markIssued(id: string, appliedKrwRate: number): Promise<void> {
    const { error } = await supabase
      .from('management_fee_invoices')
      .update({ status: 'issued', issued_at: new Date().toISOString(), exchange_rate: appliedKrwRate })
      .eq('id', id);
    if (error) throw error;
  },

  // 청구서 재작성 — 발행됨 상태를 임시저장으로 되돌린다(문서번호는 그대로 유지). 관리비를
  // 일괄 재계산한 뒤, 이미 발행된 청구서의 금액이 최신 계산과 어긋나는 걸 막기 위해 쓴다.
  // 실제 금액/항목은 이 테이블에 저장돼 있지 않고 매번 getInvoiceData로 그때그때 다시
  // 계산하므로, 여기서는 상태만 되돌리면 그다음부터 자동으로 최신 수치가 반영된다.
  async resetToDraft(id: string): Promise<void> {
    const { error } = await supabase
      .from('management_fee_invoices')
      .update({ status: 'draft', issued_at: null })
      .eq('id', id);
    if (error) throw error;
  },

  // 관리비 계산 회차가 삭제된 뒤 호출 — 그 선주+월에 남은 관리비 계산 회차가 하나도 없는데
  // 청구서가 이미 "발행됨" 상태로 남아있으면 임시저장으로 되돌린다. 청구서 금액은 저장돼
  // 있지 않고 매번 다시 계산해서 보여주므로, 근거 데이터가 사라진 채로 발행됨 상태만 남으면
  // 실제로는 존재하지 않는 계산 결과가 발행된 것처럼 보이는 모순이 생긴다.
  async syncStatusAfterCalcDeleted(ownerId: string, yearMonth: string): Promise<void> {
    const { data: shipsRaw } = await supabase.from('ships').select('id').eq('owner_id', ownerId);
    const shipIds = (shipsRaw || []).map(s => String(s.id));
    if (shipIds.length === 0) return;
    const { count } = await supabase
      .from('management_fee_periods')
      .select('id', { count: 'exact', head: true })
      .eq('year_month', yearMonth)
      .in('ship_id', shipIds);
    if ((count || 0) > 0) return;
    const { data: inv } = await supabase
      .from('management_fee_invoices')
      .select('id, status')
      .eq('owner_id', ownerId)
      .eq('year_month', yearMonth)
      .maybeSingle();
    if (inv && inv.status === 'issued') await this.resetToDraft(inv.id);
  },

  async deleteInvoice(id: string): Promise<void> {
    const { error } = await supabase.from('management_fee_invoices').delete().eq('id', id);
    if (error) throw error;
  },

  async listInvoices(yearMonth?: string): Promise<ManagementFeeInvoiceListRow[]> {
    let query = supabase.from('management_fee_invoices').select('*, companies!owner_id(name)').order('year_month', { ascending: false }).order('created_at', { ascending: false });
    if (yearMonth) query = query.eq('year_month', yearMonth);
    const { data, error } = await query;
    if (error) { console.error('Error listing management fee invoices:', error); return []; }
    return (data || []).map(row => {
      const owner = row.companies as { name?: string } | null;
      return { ...row, owner_name: owner?.name || '' } as ManagementFeeInvoiceListRow;
    });
  },

  // 선주 소속 전 선박에 걸쳐, 그 달 관리비(대리점비 등)+실비 기록+급여(총급여-OBP)+상병수당+
  // 재고용수당을 모아 청구서 조립에 필요한 형태로 반환한다. 관리비 계산이 아직 안 된 선박은
  // ships_missing_calc로 따로 분리한다(관리비 계산 화면에서 먼저 계산해야 함).
  // 템플릿 항목 통화가 USD가 아닌 경우(예: 미얀마 사회보장기금 MMK) 그 달 환율(없으면 가장 최근
  // 이전 달 환율)로 USD 환산 후 합산한다 — 환율이 전혀 없으면 그 항목은 합계에서 빼고 경고로 남긴다.
  async getInvoiceData(ownerId: string, yearMonth: string): Promise<ManagementFeeInvoiceData | null> {
    const { data: owner } = await supabase.from('companies').select('name').eq('id', ownerId).single();
    if (!owner) return null;

    const savedRates = await exchangeRateService.getExchangeRates(yearMonth);
    const krwRate = savedRates['KRW'] ?? await exchangeRateService.getLatestRate('KRW', yearMonth);

    const { data: shipsRaw } = await supabase.from('ships').select('id, name, fleet_group').eq('owner_id', ownerId).order('name');
    const allOwnerShips = (shipsRaw || []).map(s => ({ id: String(s.id), name: s.name as string, fleet_group: (s.fleet_group as string) || '' }));
    if (allOwnerShips.length === 0) {
      return { owner_id: ownerId, owner_name: owner.name, year_month: yearMonth, krw_rate_to_usd: krwRate, ships: [], ships_missing_calc: [], grand_total_usd: 0, grand_total_krw: 0 };
    }

    const allOwnerShipIds = allOwnerShips.map(s => s.id);

    const { data: periodsRaw } = await supabase
      .from('management_fee_periods')
      .select('id, ship_id')
      .eq('year_month', yearMonth)
      .in('ship_id', allOwnerShipIds);
    const periodByShip = new Map((periodsRaw || []).map(p => [String(p.ship_id), String(p.id)]));

    // 그 달에 관리비/급여를 계산할 선원이 아예 없는 선박(이번 달 승선기록이 하나도 없고, 계산된
    // 회차도 없는 선박)은 청구서 작성 대상에서 제외한다 — 계류 중인 배 등이 매번 "계산 필요"
    // 경고로 잡히는 걸 막기 위함.
    const { start, end } = monthRange(yearMonth);
    const { data: crewRecordsRaw } = await supabase
      .from('crew_embarkation_records')
      .select('ship_id, crew_member_id')
      .in('ship_id', allOwnerShipIds)
      .lte('embark_date', end)
      .or(`disembark_date.is.null,disembark_date.gte.${start}`);
    // 선원을 삭제(soft-delete)해도 그 선원의 승선기록(disembark_date=null)은 그대로 남아있어,
    // 그 선원이 삭제된 뒤에도 해당 선박이 "이번 달 승선 선원 있음"으로 계속 잡혀 영구히
    // "계산 필요" 경고가 뜨는 버그가 있었다(2026-12-08, E CHEMIST에서 발견) — 삭제된 선원의
    // 승선기록은 이 판정에서 제외한다.
    const crewMemberIdsThisMonthRange = [...new Set((crewRecordsRaw || []).map(r => String(r.crew_member_id)))];
    const { data: deletedCrewRaw } = crewMemberIdsThisMonthRange.length > 0
      ? await supabase.from('crew_members').select('id').in('id', crewMemberIdsThisMonthRange).not('deleted_at', 'is', null)
      : { data: [] as { id: string }[] };
    const deletedCrewIds = new Set((deletedCrewRaw || []).map(r => String(r.id)));
    const shipIdsWithCrew = new Set(
      (crewRecordsRaw || [])
        .filter(r => !deletedCrewIds.has(String(r.crew_member_id)))
        .map(r => String(r.ship_id)),
    );
    const ships = allOwnerShips.filter(s => periodByShip.has(s.id) || shipIdsWithCrew.has(s.id));
    if (ships.length === 0) {
      return { owner_id: ownerId, owner_name: owner.name, year_month: yearMonth, krw_rate_to_usd: krwRate, ships: [], ships_missing_calc: [], grand_total_usd: 0, grand_total_krw: 0 };
    }

    const shipIds = ships.map(s => s.id);

    const periodIds = [...periodByShip.values()];
    const [{ data: linesRaw }, { data: capsRaw }, { data: actualCostRaw }, { data: feeItemsRaw }] = await Promise.all([
      periodIds.length > 0 ? supabase.from('management_fee_lines').select('period_id, fee_item_id, template_item_id, amount, currency, crew_member_id, days_served').in('period_id', periodIds) : Promise.resolve({ data: [] as { period_id: string; fee_item_id: string; template_item_id: string | null; amount: number | null; currency: string; crew_member_id: string | null; days_served: number | null }[] }),
      periodIds.length > 0 ? supabase.from('management_fee_ship_item_caps').select('period_id, fee_item_id, currency, billed_total').in('period_id', periodIds) : Promise.resolve({ data: [] as { period_id: string; fee_item_id: string; currency: string; billed_total: number }[] }),
      periodIds.length > 0 ? supabase.from('management_fee_actual_cost_entries').select('period_id, fee_item_id, amount_usd').in('period_id', periodIds) : Promise.resolve({ data: [] as { period_id: string; fee_item_id: string; amount_usd: number }[] }),
      supabase.from('management_fee_items').select('id, name'),
    ]);
    const feeItemNameById = new Map((feeItemsRaw || []).map(f => [String(f.id), f.name as string]));

    // 부가세(VAT) 대상 항목 판정 — management_fee_template_items.is_vat_applicable을
    // template_item_id로 조회해, 그 (period, fee_item) 조합이 부가세 대상인지 표시해둔다
    // (같은 fee_item_id의 모든 조건행이 동일한 값을 갖도록 UI에서 강제하므로, 그 fee_item에
    // 속한 라인 중 하나만 확인해도 충분하다).
    const templateItemIds = [...new Set((linesRaw || []).map(l => l.template_item_id).filter((v): v is string => !!v))];
    const { data: vatFlagsRaw } = templateItemIds.length > 0
      ? await supabase.from('management_fee_template_items').select('id, is_vat_applicable').in('id', templateItemIds)
      : { data: [] as { id: string; is_vat_applicable: boolean }[] };
    const vatApplicableByTemplateItemId = new Map((vatFlagsRaw || []).map(t => [String(t.id), !!t.is_vat_applicable]));
    const vatApplicableFeeItemKeys = new Set<string>(); // `${period_id}::${fee_item_id}`
    for (const l of linesRaw || []) {
      if (l.template_item_id && vatApplicableByTemplateItemId.get(String(l.template_item_id))) {
        vatApplicableFeeItemKeys.add(`${l.period_id}::${l.fee_item_id}`);
      }
    }

    // 라인/캡에 등장하는 USD 외 통화를 한 번에 모아 환율을 미리 해결해둔다(루프 안에서 매번 조회하지 않도록)
    const foreignCurrencies = new Set<string>();
    for (const l of linesRaw || []) if (l.currency !== 'USD') foreignCurrencies.add(l.currency);
    for (const c of capsRaw || []) if (c.currency !== 'USD') foreignCurrencies.add(c.currency);
    const rateByCurrency = new Map<string, number | null>();
    await Promise.all([...foreignCurrencies].map(async cur => {
      rateByCurrency.set(cur, savedRates[cur] ?? await exchangeRateService.getLatestRate(cur, yearMonth));
    }));

    const warningsByPeriod = new Map<string, Set<string>>();
    const addWarning = (periodId: string, msg: string) => {
      const set = warningsByPeriod.get(periodId) || new Set<string>();
      set.add(msg);
      warningsByPeriod.set(periodId, set);
    };
    // amount(해당 currency 단위)를 USD로 환산 — USD면 그대로, 아니면 rateByCurrency로 나눔.
    // 환율이 없으면 null을 반환해 호출부에서 합계 제외 + 경고 처리하게 한다.
    const toUsd = (amount: number, currency: string, periodId: string, itemName: string): number | null => {
      if (currency === 'USD') return amount;
      const rate = rateByCurrency.get(currency);
      if (!rate) { addWarning(periodId, `환율 미등록: ${currency} (${itemName})`); return null; }
      return amount / rate;
    };

    // 상한이 걸린 항목은 caps.billed_total을 쓰고, 그 외 항목은 lines.amount 합계를 쓴다
    const cappedKeys = new Set((capsRaw || []).map(c => `${c.period_id}::${c.fee_item_id}`));
    const feeTotalsByPeriod = new Map<string, Record<string, number>>();
    const vatBaseUsdByPeriod = new Map<string, number>();
    const addVatBase = (periodId: string, feeItemId: string, usdAmount: number) => {
      if (!vatApplicableFeeItemKeys.has(`${periodId}::${feeItemId}`)) return;
      vatBaseUsdByPeriod.set(periodId, (vatBaseUsdByPeriod.get(periodId) || 0) + usdAmount);
    };
    for (const c of capsRaw || []) {
      const name = feeItemNameById.get(String(c.fee_item_id)) || 'Unknown';
      const usdAmount = toUsd(Number(c.billed_total), c.currency, c.period_id, name);
      if (usdAmount == null) continue;
      const rec = feeTotalsByPeriod.get(c.period_id) || {};
      rec[name] = (rec[name] || 0) + usdAmount;
      feeTotalsByPeriod.set(c.period_id, rec);
      addVatBase(c.period_id, String(c.fee_item_id), usdAmount);
    }
    for (const l of linesRaw || []) {
      if (l.amount == null) continue;
      if (cappedKeys.has(`${l.period_id}::${l.fee_item_id}`)) continue;
      const name = feeItemNameById.get(String(l.fee_item_id)) || 'Unknown';
      const usdAmount = toUsd(Number(l.amount), l.currency, l.period_id, name);
      if (usdAmount == null) continue;
      const rec = feeTotalsByPeriod.get(l.period_id) || {};
      rec[name] = (rec[name] || 0) + usdAmount;
      feeTotalsByPeriod.set(l.period_id, rec);
      addVatBase(l.period_id, String(l.fee_item_id), usdAmount);
    }

    // "급여&수당" 탭의 대리점비/KPI/SD Fee/선발비/통신비/대리점비 계산일수 열 — 선박 합계가
    // 아니라 선원 단위로 보여줘야 하므로, 상한(cap) 적용 여부와 무관하게 각 라인의 원래 금액을
    // crew_member_id별로 따로 쌓아둔다(상한은 선박 전체 합계 개념이라 선원별 행에는 적용하지 않음).
    const FEE_ITEM_TO_ROW_FIELD: Record<string, keyof Pick<ManagementFeeInvoiceCrewSalaryRow, 'agency_fee' | 'kpi' | 'sd_fee' | 'dispatch_fee' | 'comms_fee'>> = {
      '대리점비': 'agency_fee',
      'KPI Contribution': 'kpi',
      'SD Fee': 'sd_fee',
      '선발비': 'dispatch_fee',
      '통신비': 'comms_fee',
    };
    const feeByPeriodCrew = new Map<string, Partial<Record<'agency_fee' | 'kpi' | 'sd_fee' | 'dispatch_fee' | 'comms_fee', number>>>();
    const agencyCalcDaysByPeriodCrew = new Map<string, number>();
    for (const l of linesRaw || []) {
      if (l.amount == null || !l.crew_member_id) continue;
      const name = feeItemNameById.get(String(l.fee_item_id)) || 'Unknown';
      const field = FEE_ITEM_TO_ROW_FIELD[name];
      const key = `${l.period_id}::${l.crew_member_id}`;
      if (l.days_served != null) agencyCalcDaysByPeriodCrew.set(key, l.days_served);
      if (!field) continue;
      const usdAmount = toUsd(Number(l.amount), l.currency, l.period_id, name);
      if (usdAmount == null) continue;
      const rec = feeByPeriodCrew.get(key) || {};
      rec[field] = (rec[field] || 0) + usdAmount;
      feeByPeriodCrew.set(key, rec);
    }

    // 실비 기록(management_fee_actual_cost_entries)은 amount_usd가 이미 USD로 직접 입력된
    // 값이라 환산 대상이 아니다.
    const actualCostTotalsByPeriod = new Map<string, Record<string, number>>();
    for (const e of actualCostRaw || []) {
      const name = feeItemNameById.get(String(e.fee_item_id)) || 'Unknown';
      const rec = actualCostTotalsByPeriod.get(e.period_id) || {};
      rec[name] = (rec[name] || 0) + Number(e.amount_usd);
      actualCostTotalsByPeriod.set(e.period_id, rec);
    }

    // 급여(선주 청구 기준)/재고용수당은 crew_payslip_items에서, 상병수당은 sickPayService에서 집계.
    // "선주에게 청구할 급여"는 선원 실지급 기준(base_amount)과 다르다 — salary_components.
    // owner_billing_basis에 따라 항목별로 별도 판단한다:
    //  - monthly: 그 항목의 "이번 달분" 라인(접미사 없는 이름, payment_type='immediate')을 매달 청구.
    //    후불성(선원 지급은 하선월 일괄) 항목이라도 회사가 매달 적립분을 선주에게 미리 걷어두는
    //    구조라면 여기 해당한다 (예: L/P).
    //  - on_disembark: 매달분은 청구하지 않고, 하선월에만 나오는 누적 일괄지급 라인
    //    (payment_type='deferred_payout', "이름 (Lump Sum)")만 그 달에 청구한다 (예: C/C/B).
    const { data: periods } = await supabase.from('crew_payroll_periods').select('id, ship_id').eq('year_month', yearMonth).in('ship_id', shipIds);
    const payrollPeriodByShip = new Map((periods || []).map(p => [String(p.ship_id), String(p.id)]));
    const payrollPeriodIds = [...payrollPeriodByShip.values()];

    const { data: payslipsRaw } = payrollPeriodIds.length > 0
      ? await supabase.from('crew_payslips')
          .select('id, period_id, crew_member_id, embarkation_record_id, rank_grade, days_served, total_allowance, crew_members!crew_member_id(name, name_english, passport_number, nationality, owner_employee_number), ranks:rank_id(name, rank_code)')
          .in('period_id', payrollPeriodIds)
      : {
          data: [] as {
            id: string; period_id: string; crew_member_id: string; embarkation_record_id: string | null;
            rank_grade: string | null; days_served: number | null; total_allowance: number;
            crew_members: { name: string; name_english: string; passport_number: string | null; nationality: string | null; owner_employee_number: string | null } | null;
            ranks: { name: string; rank_code: string } | null;
          }[],
        };
    const payslipIds = (payslipsRaw || []).map(p => p.id);

    // 승선일/하선일/ON·OFF 판정용 — 각 급여명세서가 가리키는 승선기록을 그대로 가져온다(월 범위
    // 재조회가 아니라 embarkation_record_id로 직접 매칭하므로 1:1 정확히 맞음).
    const embarkationRecordIds = [...new Set((payslipsRaw || []).map(p => p.embarkation_record_id).filter((v): v is string => !!v))];
    const { data: embarkRecordsRaw } = embarkationRecordIds.length > 0
      ? await supabase.from('crew_embarkation_records').select('id, embark_date, disembark_date').in('id', embarkationRecordIds)
      : { data: [] as { id: string; embark_date: string; disembark_date: string | null }[] };
    const embarkRecordById = new Map((embarkRecordsRaw || []).map(r => [String(r.id), r]));

    const { data: ownerBillingComponentsRaw } = await supabase.from('salary_components').select('name, owner_billing_basis').eq('component_type', 'earning');
    const ownerBillingBasisByComponentName = new Map((ownerBillingComponentsRaw || []).map(c => [c.name as string, (c.owner_billing_basis as 'monthly' | 'on_disembark') || 'monthly']));

    // OBP/FKSU는 선주가 선원 급여에서 매달 공제하는 항목이라 선주 청구 급여에서도 그대로 공제한다.
    // 재고용수당은 allowance_items.name을 그대로 복사한 자유 텍스트라 실제로는 "Rehire
    // Allowance"로 등록돼 있을 수 있음 — code='rehire' 기준으로 실제 쓰인 이름을 찾는다
    // (하드코딩된 한글 문자열로만 찾아서 GREEN ONE 등 일부 선원의 재고용수당이 청구서에서
    // 통째로 빠지던 버그, 2026-12-08).
    const rehireNames = await allowanceService.getRehireAllowanceItemNames();
    const { data: itemsRaw } = payslipIds.length > 0
      ? await supabase.from('crew_payslip_items').select('payslip_id, name, category, source, payment_type, amount').in('payslip_id', payslipIds).in('name', ['OBP', 'FKSU', ...rehireNames])
      : { data: [] as { payslip_id: string; name: string; category: string; source: string; payment_type: string; amount: number }[] };
    const obpByPayslip = new Map<string, number>();
    const fksuByPayslip = new Map<string, number>();
    const reemploymentByPayslip = new Map<string, number>();
    for (const it of itemsRaw || []) {
      if (it.name === 'OBP' && it.category === 'deduction') obpByPayslip.set(it.payslip_id, (obpByPayslip.get(it.payslip_id) || 0) + Number(it.amount));
      if (it.name === 'FKSU' && it.category === 'deduction') fksuByPayslip.set(it.payslip_id, (fksuByPayslip.get(it.payslip_id) || 0) + Number(it.amount));
      if (rehireNames.includes(it.name)) reemploymentByPayslip.set(it.payslip_id, (reemploymentByPayslip.get(it.payslip_id) || 0) + Number(it.amount));
    }

    // 급여 템플릿 항목(source='template', 급여 항목) 중 선주 청구 대상만 골라 payslip별로 합산
    const { data: templateEarningItemsRaw } = payslipIds.length > 0
      ? await supabase.from('crew_payslip_items').select('payslip_id, name, payment_type, amount').in('payslip_id', payslipIds).eq('source', 'template').eq('category', 'earning').in('payment_type', ['immediate', 'deferred_payout'])
      : { data: [] as { payslip_id: string; name: string; payment_type: string; amount: number }[] };
    const ownerBilledSalaryByPayslip = new Map<string, number>();
    // "급여&수당" 탭의 B/W·O/T·O/A·F/S/A·L/P·S/A·C/C/B 열 — 위 합계와 같은 포함 규칙을 적용해
    // 선원별·항목명별로도 따로 쌓아둔다(합계는 그대로 ownerBilledSalaryByPayslip에서 가져옴).
    const salaryItemsByPayslip = new Map<string, Record<string, number>>();
    for (const it of templateEarningItemsRaw || []) {
      const lumpMatch = it.name.match(/^(.+) \(Lump Sum\)$/);
      const isLumpSum = it.payment_type === 'deferred_payout' && !!lumpMatch;
      const baseName = isLumpSum ? lumpMatch![1] : it.name;
      const basis = ownerBillingBasisByComponentName.get(baseName) || 'monthly';
      const include = isLumpSum ? basis === 'on_disembark' : basis === 'monthly';
      if (!include) continue;
      ownerBilledSalaryByPayslip.set(it.payslip_id, (ownerBilledSalaryByPayslip.get(it.payslip_id) || 0) + Number(it.amount));
      const rec = salaryItemsByPayslip.get(it.payslip_id) || {};
      rec[baseName] = (rec[baseName] || 0) + Number(it.amount);
      salaryItemsByPayslip.set(it.payslip_id, rec);
    }

    // "급여&수당" 탭의 "신규" 비고 판정 — 이 선박에서 그 선원의 가장 빠른 embark_date를 찾아,
    // 이번 달 기록의 embark_date가 그것과 같으면(=그 선박에서 처음 승선) "신규"로 본다.
    const crewMemberIdsThisMonth = [...new Set((payslipsRaw || []).map(p => p.crew_member_id))];
    const { data: allEmbarksForShipsRaw } = crewMemberIdsThisMonth.length > 0
      ? await supabase.from('crew_embarkation_records').select('ship_id, crew_member_id, embark_date').in('ship_id', shipIds).in('crew_member_id', crewMemberIdsThisMonth)
      : { data: [] as { ship_id: string; crew_member_id: string; embark_date: string }[] };
    const firstEmbarkByShipCrew = new Map<string, string>();
    for (const r of allEmbarksForShipsRaw || []) {
      const key = `${r.ship_id}::${r.crew_member_id}`;
      const prev = firstEmbarkByShipCrew.get(key);
      if (!prev || r.embark_date < prev) firstEmbarkByShipCrew.set(key, r.embark_date);
    }

    // 승진 반영(사용자 확정 2026-12-07) — 그 달 범위에 발령(status='executed')된 승진/강등
    // 조회. 0건이라도 정상(현재 운영 DB 기준) — 로직은 발생 시를 위해 구현해둔다.
    const { data: dispatchOrdersRaw } = crewMemberIdsThisMonth.length > 0
      ? await supabase.from('crew_dispatch_orders')
          .select('crew_member_id, ship_id, new_rank_id, new_grade, effective_date')
          .in('crew_member_id', crewMemberIdsThisMonth)
          .eq('status', 'executed')
          .gte('effective_date', start)
          .lte('effective_date', end)
      : { data: [] as { crew_member_id: string; ship_id: string | null; new_rank_id: string | null; new_grade: string | null; effective_date: string }[] };
    const dispatchByShipCrew = new Map<string, { new_rank_id: string | null; new_grade: string | null; effective_date: string }>();
    for (const d of dispatchOrdersRaw || []) {
      if (!d.ship_id) continue;
      dispatchByShipCrew.set(`${d.ship_id}::${d.crew_member_id}`, d);
    }
    const dispatchNewRankIds = [...new Set((dispatchOrdersRaw || []).map(d => d.new_rank_id).filter((v): v is string => !!v))];
    const { data: dispatchRanksRaw } = dispatchNewRankIds.length > 0
      ? await supabase.from('ranks').select('id, name, rank_code').in('id', dispatchNewRankIds)
      : { data: [] as { id: string; name: string; rank_code: string }[] };
    const rankById = new Map((dispatchRanksRaw || []).map(r => [String(r.id), r]));

    // "급여&수당" 탭 — 선박별 급여 총액 1줄이 아니라 선원(승선기록)별로 내역을 보여줘야 하므로,
    // 합산과 동시에 선원별 상세 행도 같이 쌓아둔다(승진 발령이 있으면 2행으로 분리됨).
    const payrollByShip = new Map<string, { gross: number; reemployment: number; crewCount: number }>();
    const crewSalaryRowsByShip = new Map<string, ManagementFeeInvoiceCrewSalaryRow[]>();
    for (const [shipId, periodId] of payrollPeriodByShip) {
      const shipPayslips = (payslipsRaw || []).filter(p => p.period_id === periodId);
      const shipMeta = ships.find(s => s.id === shipId);
      const mgmtFeePeriodId = periodByShip.get(shipId) || null;
      let gross = 0;
      let reemployment = 0;
      const rows: ManagementFeeInvoiceCrewSalaryRow[] = [];
      for (const p of shipPayslips) {
        const rowGross = (ownerBilledSalaryByPayslip.get(p.id) || 0) + Number(p.total_allowance) - (obpByPayslip.get(p.id) || 0) - (fksuByPayslip.get(p.id) || 0);
        const rowReemployment = reemploymentByPayslip.get(p.id) || 0;
        gross += rowGross;
        reemployment += rowReemployment;

        const crew = p.crew_members as { name: string; name_english: string; passport_number: string | null; nationality: string | null; owner_employee_number: string | null } | null;
        const rank = p.ranks as { name: string; rank_code: string } | null;
        const embarkRecord = p.embarkation_record_id ? embarkRecordById.get(p.embarkation_record_id) : null;
        const embarkInMonth = !!embarkRecord && embarkRecord.embark_date >= start && embarkRecord.embark_date <= end;
        const disembarkInMonth = !!embarkRecord?.disembark_date && embarkRecord.disembark_date >= start && embarkRecord.disembark_date <= end;
        const feeKey = mgmtFeePeriodId ? `${mgmtFeePeriodId}::${p.crew_member_id}` : '';
        const feeRec = feeKey ? (feeByPeriodCrew.get(feeKey) || {}) : {};
        const salaryRec = salaryItemsByPayslip.get(p.id) || {};
        // embarkInMonth도 같이 봐야 한다 — 승선월~하선월이 두 달에 걸친 경우 두 달의 명세서가
        // 같은 embarkation_record_id(=같은 embark_date)를 참조하므로, embarkInMonth 없이
        // 날짜만 비교하면 하선월에도 "신규"가 잘못 붙는다(실데이터로 발견, 2026-12-21 — GREEN
        // ONE YUDA ISKANDAR 11월 승선/12월 하선 케이스에서 양쪽 다 "신규"로 나옴).
        const isFirstEver = embarkInMonth && !!embarkRecord && firstEmbarkByShipCrew.get(`${shipId}::${p.crew_member_id}`) === embarkRecord.embark_date;

        const baseRow: ManagementFeeInvoiceCrewSalaryRow = {
          crew_member_id: p.crew_member_id,
          ship_name: shipMeta?.name || '',
          owner_employee_number: crew?.owner_employee_number || '',
          passport_number: crew?.passport_number || '',
          rank_label: rank ? `${rank.rank_code}${p.rank_grade ? `(${p.rank_grade})` : ''}` : '',
          crew_name: crew?.name || crew?.name_english || '',
          embark_date: embarkInMonth ? embarkRecord!.embark_date : '',
          disembark_date: disembarkInMonth ? embarkRecord!.disembark_date! : '',
          on_off_flag: disembarkInMonth ? 'OFF' : embarkInMonth ? 'ON' : '',
          salary_days: p.days_served || 0,
          agency_calc_days: feeKey ? (agencyCalcDaysByPeriodCrew.get(feeKey) || 0) : 0,
          bw: salaryRec['BW'] || 0,
          ot: salaryRec['OT'] || 0,
          oa: salaryRec['OA'] || 0,
          fsa: salaryRec['FSA'] || 0,
          lp: salaryRec['LP'] || 0,
          sa: salaryRec['SA'] || 0,
          ccb: salaryRec['CCB'] || 0,
          fksu: fksuByPayslip.get(p.id) || 0,
          total_wage: rowGross,
          obp: obpByPayslip.get(p.id) || 0,
          reemployment: rowReemployment,
          agency_fee: feeRec.agency_fee || 0,
          kpi: feeRec.kpi || 0,
          sd_fee: feeRec.sd_fee || 0,
          dispatch_fee: feeRec.dispatch_fee || 0,
          comms_fee: feeRec.comms_fee || 0,
          remark: isFirstEver ? '신규' : '',
          fleet_group: shipMeta?.fleet_group || '',
          nationality: crew?.nationality || '',
          sick_pay: 0,
        };

        const dispatch = dispatchByShipCrew.get(`${shipId}::${p.crew_member_id}`);
        rows.push(...(dispatch ? splitRowForPromotion(baseRow, dispatch, rankById, start, end) : [baseRow]));
      }
      payrollByShip.set(shipId, { gross, reemployment, crewCount: shipPayslips.length });
      crewSalaryRowsByShip.set(shipId, rows);
    }

    // 상병수당 — 선박별로 그 달 상병 케이스를 조회해 합산(USD 아닌 경우도 있을 수 있으나 sick
    // pay 레코드는 currency 필드가 있고 대부분 USD로 운영되므로 여기서는 USD로 취급). "급여&수당"
    // 탭에서 선원별로 보여줘야 하므로, 이미 쌓아둔 선원별 상세 행 중 같은 crew_member_id의
    // 가장 마지막 행(승진 분리 시 재승선행)에 더해 넣는다 — 급여 자체가 없는 선원(상병만 있는
    // 선원)은 새 행을 만든다.
    const sickPayByShip = new Map<string, number>();
    await Promise.all(shipIds.map(async shipId => {
      const rows = await sickPayService.getSickPayForShipMonth(shipId, yearMonth);
      sickPayByShip.set(shipId, rows.reduce((s, r) => s + r.this_month_amount, 0));
      const shipMeta = ships.find(s => s.id === shipId);
      const shipRows = crewSalaryRowsByShip.get(shipId) || [];
      for (const r of rows) {
        let lastIdx = -1;
        for (let i = shipRows.length - 1; i >= 0; i--) {
          if (shipRows[i].crew_member_id === r.crew_member_id) { lastIdx = i; break; }
        }
        if (lastIdx >= 0) {
          shipRows[lastIdx].sick_pay += r.this_month_amount;
        } else {
          shipRows.push({
            crew_member_id: r.crew_member_id, ship_name: shipMeta?.name || '',
            owner_employee_number: '', passport_number: '', rank_label: r.rank_code || '',
            crew_name: r.crew_name, embark_date: '', disembark_date: '', on_off_flag: '',
            salary_days: 0, agency_calc_days: 0, bw: 0, ot: 0, oa: 0, fsa: 0, lp: 0, sa: 0, ccb: 0, fksu: 0,
            total_wage: 0, obp: 0, reemployment: 0, agency_fee: 0, kpi: 0, sd_fee: 0, dispatch_fee: 0, comms_fee: 0,
            remark: '', fleet_group: shipMeta?.fleet_group || '', nationality: '',
            sick_pay: r.this_month_amount,
          });
        }
      }
      crewSalaryRowsByShip.set(shipId, shipRows);
    }));

    const resultShips: ManagementFeeInvoiceShipData[] = [];
    const missingCalc: { ship_id: string; ship_name: string }[] = [];

    for (const ship of ships) {
      const periodId = periodByShip.get(ship.id) || null;
      const payroll = payrollByShip.get(ship.id) || { gross: 0, reemployment: 0, crewCount: 0 };
      const sickPay = sickPayByShip.get(ship.id) || 0;
      const feeTotals = periodId ? (feeTotalsByPeriod.get(periodId) || {}) : {};
      const actualCostTotals = periodId ? (actualCostTotalsByPeriod.get(periodId) || {}) : {};
      const warnings = periodId ? [...(warningsByPeriod.get(periodId) || [])] : [];

      const feeSum = Object.values(feeTotals).reduce((s, v) => s + v, 0);
      const actualCostSum = Object.values(actualCostTotals).reduce((s, v) => s + v, 0);
      const usdTotal = payroll.gross + sickPay + payroll.reemployment + feeSum + actualCostSum;

      // 원화(KRW) 청구액 = 부가세 대상 항목의 USD 합계를 그 달 KRW 환율로 환산한 뒤 10%.
      // usd_total 전체를 환율로 단순 환산한 값이 아니다 (실제 샘플 청구서로 확인됨).
      const vatBaseUsd = periodId ? (vatBaseUsdByPeriod.get(periodId) || 0) : 0;
      const krwTotal = krwRate ? Math.round(vatBaseUsd * krwRate * 0.1) : 0;

      if (!periodId) missingCalc.push({ ship_id: ship.id, ship_name: ship.name });

      resultShips.push({
        ship_id: ship.id,
        ship_name: ship.name,
        fleet_group: ship.fleet_group,
        period_id: periodId,
        crew_count: payroll.crewCount,
        payroll_gross_minus_obp: payroll.gross,
        sick_pay_total: sickPay,
        reemployment_allowance_total: payroll.reemployment,
        crew_salary_rows: crewSalaryRowsByShip.get(ship.id) || [],
        fee_item_totals: feeTotals,
        actual_cost_totals: actualCostTotals,
        usd_total: usdTotal,
        vat_base_usd: vatBaseUsd,
        krw_total: krwTotal,
        warnings,
      });
    }

    const grandTotalUsd = resultShips.reduce((s, sh) => s + sh.usd_total, 0);
    const grandTotalKrw = resultShips.reduce((s, sh) => s + sh.krw_total, 0);

    return {
      owner_id: ownerId,
      owner_name: owner.name,
      year_month: yearMonth,
      krw_rate_to_usd: krwRate,
      ships: resultShips,
      ships_missing_calc: missingCalc,
      grand_total_usd: grandTotalUsd,
      grand_total_krw: grandTotalKrw,
    };
  },
};
