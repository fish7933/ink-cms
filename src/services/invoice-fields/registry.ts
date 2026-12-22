// 청구서 템플릿 엔진의 계산 필드 레지스트리 — "템플릿으로 설정 가능한 표면". 각 row_context가
// 실제로 어떤 값을 노출하는지 한곳에 모아두고, 템플릿 에디터의 필드 선택 UI와 AI 드래프트
// 프롬프트(§5)가 항상 같은 소스를 쓰게 한다. 무거운 계산(교차 테이블 조인)은 전혀 하지 않고,
// 이미 계산되어 들어온 객체(getInvoiceData/buildActualCostEntriesByShip의 결과)에서 값만 뽑는다.

import { supabase } from '@/lib/supabase';
import type { FieldDescriptor, FieldManifestEntry, FieldRegistryForContext, RowContext } from './types';

export const crewSalaryRowFields: FieldRegistryForContext<'crew_salary_row'> = {
  ship_name: { label: '선명', valueType: 'text', get: r => r.ship_name },
  owner_employee_number: { label: '사번', valueType: 'text', get: r => r.owner_employee_number },
  passport_number: { label: '여권', valueType: 'text', get: r => r.passport_number },
  rank_label: { label: '직책', valueType: 'text', get: r => r.rank_label },
  crew_name: { label: '성명', valueType: 'text', get: r => r.crew_name },
  embark_date: { label: '승선일', valueType: 'date', get: r => r.embark_date },
  disembark_date: { label: '하선일', valueType: 'date', get: r => r.disembark_date },
  on_off_flag: { label: '승/하선', valueType: 'text', get: r => r.on_off_flag },
  salary_days: { label: '급여일수', valueType: 'number', get: r => r.salary_days },
  agency_calc_days: { label: '대리점비 계산일수', valueType: 'number', get: r => r.agency_calc_days },
  bw: { label: 'B/W', valueType: 'number', get: r => r.bw },
  ot: { label: 'O/T', valueType: 'number', get: r => r.ot },
  oa: { label: 'O/A', valueType: 'number', get: r => r.oa },
  fsa: { label: 'F/S/A', valueType: 'number', get: r => r.fsa },
  lp: { label: 'L/P', valueType: 'number', get: r => r.lp },
  sa: { label: 'S/A', valueType: 'number', get: r => r.sa },
  ccb: { label: 'C/C/B', valueType: 'number', get: r => r.ccb },
  fksu: { label: 'FKSU', valueType: 'number', get: r => r.fksu },
  total_wage: { label: '월급여', valueType: 'number', get: r => r.total_wage },
  obp: { label: 'OBP', valueType: 'number', get: r => r.obp },
  reemployment: { label: '재고용수당', valueType: 'number', get: r => r.reemployment },
  agency_fee: { label: '대리점비', valueType: 'number', get: r => r.agency_fee },
  kpi: { label: 'KPI', valueType: 'number', get: r => r.kpi },
  sd_fee: { label: 'SD Fee', valueType: 'number', get: r => r.sd_fee },
  dispatch_fee: { label: '선발비', valueType: 'number', get: r => r.dispatch_fee },
  comms_fee: { label: '통신비', valueType: 'number', get: r => r.comms_fee },
  remark: { label: '비고', valueType: 'text', get: r => r.remark },
  fleet_group: { label: '선대', valueType: 'text', get: r => r.fleet_group },
  nationality: { label: '국적', valueType: 'text', get: r => r.nationality },
  sick_pay: { label: '상병수당', valueType: 'number', get: r => r.sick_pay },
};

// ship_summary(표지)와 ship_totals(비용상세내역 매트릭스)는 같은 ManagementFeeInvoiceShipData를
// 다루지만 섹션 타입(row_table vs matrix_table)만 다르므로 같은 정적 필드 집합을 공유한다.
export const shipTotalsFields: FieldRegistryForContext<'ship_totals'> = {
  ship_name: { label: '선명', valueType: 'text', get: s => s.ship_name },
  fleet_group: { label: '선대', valueType: 'text', get: s => s.fleet_group },
  crew_count: { label: '총 선원수', valueType: 'number', get: s => s.crew_count },
  payroll_gross_minus_obp: { label: '선원급여(총급여-OBP)', valueType: 'number', get: s => s.payroll_gross_minus_obp },
  sick_pay_total: { label: '선원급여(상병수당)', valueType: 'number', get: s => s.sick_pay_total },
  reemployment_allowance_total: { label: '재고용수당', valueType: 'number', get: s => s.reemployment_allowance_total },
  usd_total: { label: '외화 총액', valueType: 'number', get: s => s.usd_total },
  vat_base_usd: { label: '부가세 과세표준(USD)', valueType: 'number', get: s => s.vat_base_usd },
  krw_total: { label: '원화 총액', valueType: 'number', get: s => s.krw_total },
};
export const shipSummaryFields = shipTotalsFields as unknown as FieldRegistryForContext<'ship_summary'>;

export const actualCostEntryFields: FieldRegistryForContext<'actual_cost_entry'> = {
  ship_name: { label: '선박', valueType: 'text', get: e => e.ship_name },
  fee_item_name: { label: '비용', valueType: 'text', get: e => e.fee_item_name },
  currency: { label: '화폐단위', valueType: 'text', get: e => e.currency },
  unit_price: { label: '개별 금액', valueType: 'number', get: e => e.unit_price ?? '' },
  quantity: { label: '개수/인원', valueType: 'number', get: e => e.quantity ?? '' },
  amount_usd: { label: '금액(USD)', valueType: 'number', get: e => e.amount_usd },
  remark: { label: '비고', valueType: 'text', get: e => e.remark || '' },
};

export const fleetGroupFields: FieldRegistryForContext<'fleet_group'> = {
  ship_name: { label: '선명', valueType: 'text', get: f => f.ship_name },
  fleet_group: { label: '선대', valueType: 'text', get: f => f.fleet_group },
};

// fee_item_totals/actual_cost_totals는 management_fee_items 카탈로그의 이름(런타임에 늘어날
// 수 있음)으로 키가 잡힌 Record라서 고정 필드로 등록할 수 없다 — `fee_item:<이름>` /
// `actual_cost:<이름>` 접두사가 붙은 field_ref를 이 함수가 해석해 그 자리에서 값을 뽑는다.
export function resolveDynamicShipTotalsField(fieldRef: string): FieldDescriptor<import('./types').RowContextDataMap['ship_totals']> | null {
  const feeMatch = fieldRef.match(/^fee_item:(.+)$/);
  if (feeMatch) {
    const name = feeMatch[1];
    return { label: name, valueType: 'number', get: s => s.fee_item_totals[name] || 0 };
  }
  const actualCostMatch = fieldRef.match(/^actual_cost:(.+)$/);
  if (actualCostMatch) {
    const name = actualCostMatch[1];
    return { label: name, valueType: 'number', get: s => s.actual_cost_totals[name] || 0 };
  }
  return null;
}

const STATIC_REGISTRIES: Record<RowContext, FieldRegistryForContext<RowContext>> = {
  ship_summary: shipSummaryFields as FieldRegistryForContext<RowContext>,
  crew_salary_row: crewSalaryRowFields as FieldRegistryForContext<RowContext>,
  actual_cost_entry: actualCostEntryFields as FieldRegistryForContext<RowContext>,
  fleet_group: fleetGroupFields as FieldRegistryForContext<RowContext>,
  ship_totals: shipTotalsFields as FieldRegistryForContext<RowContext>,
};

// field_ref 하나를 실제 FieldDescriptor로 해석 — 정적 레지스트리 먼저, ship_totals/
// ship_summary면 동적(fee_item:/actual_cost:) 접두사도 시도한다.
export function resolveFieldRef(context: RowContext, fieldRef: string): FieldDescriptor<unknown> | null {
  const staticField = STATIC_REGISTRIES[context][fieldRef];
  if (staticField) return staticField as FieldDescriptor<unknown>;
  if (context === 'ship_totals' || context === 'ship_summary') {
    return resolveDynamicShipTotalsField(fieldRef) as FieldDescriptor<unknown> | null;
  }
  return null;
}

// 템플릿 에디터의 필드 선택 UI + AI 드래프트 프롬프트(§5)가 쓰는 평탄화된 필드 목록 — DB의
// management_fee_items 카탈로그를 조회해 동적 fee_item/actual_cost 필드까지 전부 펼쳐서
// 내보낸다(코드와 항상 동기화되도록 하드코딩 목록을 따로 유지하지 않음).
export async function getFieldRegistryManifest(): Promise<FieldManifestEntry[]> {
  const entries: FieldManifestEntry[] = [];
  for (const [context, registry] of Object.entries(STATIC_REGISTRIES) as [RowContext, FieldRegistryForContext<RowContext>][]) {
    for (const [key, field] of Object.entries(registry)) {
      entries.push({ context, key, label: field.label, valueType: field.valueType });
    }
  }

  const { data: feeItemsRaw } = await supabase.from('management_fee_items').select('name, default_billing_basis').eq('is_active', true);
  for (const item of feeItemsRaw || []) {
    const prefix = item.default_billing_basis === 'actual_cost' ? 'actual_cost' : 'fee_item';
    for (const context of ['ship_totals', 'ship_summary'] as const) {
      entries.push({ context, key: `${prefix}:${item.name}`, label: item.name as string, valueType: 'number' });
    }
  }
  return entries;
}
