// 청구서 템플릿 엔진의 "계산 필드 레지스트리" 타입 — 템플릿이 설정 가능한 표면(필드 선택)과
// 코드가 필요한 영역(이미 계산된 값)을 분리한다. row_context별로 어떤 데이터 객체를 다루는지
// 고정해두고, 레지스트리는 그 객체에서 값을 뽑아내는 얇은 getter만 제공한다.

import type { ManagementFeeInvoiceCrewSalaryRow, ManagementFeeInvoiceShipData } from '@/services/management-fee-invoice.service';
import type { ManagementFeeLedgerActualCostEntry } from '@/services/management-fee-calc.service';

export type RowContext = 'ship_summary' | 'crew_salary_row' | 'actual_cost_entry' | 'fleet_group' | 'ship_totals';

// actual_cost_entry/fleet_group은 ManagementFeeInvoiceShipData 등에 ship_name을 덧붙인
// 평탄화된 행 형태로 재구성해서 레지스트리에 넘긴다(§2 provider 역할 — 기존 뷰/엑셀의 평탄화
// 로직을 그대로 재사용).
export interface ActualCostEntryContext extends ManagementFeeLedgerActualCostEntry {
  ship_name: string;
}

export interface FleetGroupContext {
  ship_name: string;
  fleet_group: string;
}

export interface RowContextDataMap {
  ship_summary: ManagementFeeInvoiceShipData;
  crew_salary_row: ManagementFeeInvoiceCrewSalaryRow;
  actual_cost_entry: ActualCostEntryContext;
  fleet_group: FleetGroupContext;
  ship_totals: ManagementFeeInvoiceShipData;
}

export type FieldValueType = 'number' | 'text' | 'date';

export interface FieldDescriptor<T> {
  label: string;
  valueType: FieldValueType;
  get: (ctx: T) => number | string;
}

export type FieldRegistryForContext<C extends RowContext> = Record<string, FieldDescriptor<RowContextDataMap[C]>>;

export interface FieldManifestEntry {
  context: RowContext;
  key: string;
  label: string;
  valueType: FieldValueType;
}

// DB 행 그대로의 형태(invoice_document_templates/sections/fields) — service/renderer가
// 공유해서 쓴다. 템플릿은 특정 선주에 묶이지 않는 재사용 가능한 "양식"이다 — 어느 선주가
// 어느 템플릿을 쓰는지는 InvoiceDocumentTemplateAssignment가 별도로 결정한다(사용자 요청
// 2026-12-22 — "하나마린 청구서라 하더라도 KSS 템플릿으로 만들 수 있도록").
export interface InvoiceDocumentTemplate {
  id: string;
  name: string;
  status: 'draft' | 'published';
  source: 'manual' | 'ai_draft';
  notes: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

// 선주 1명당 정확히 1행 — "지금 이 선주는 어떤 템플릿을 쓰는가"라는 단일 포인터다. 재배정하기
// 전까지는 계속 같은 템플릿으로 고정된다(사용자 요청: "지속적으로 해당 템플릿으로 지정").
export interface InvoiceDocumentTemplateAssignment {
  id: string;
  owner_id: string;
  template_id: string;
  assigned_by?: string | null;
  assigned_at: string;
  updated_at: string;
}

export type SectionType = 'cover_summary' | 'row_table' | 'matrix_table';

export interface InvoiceDocumentSection {
  id: string;
  template_id: string;
  section_key: string;
  title: string;
  section_type: SectionType;
  row_context: RowContext;
  display_order: number;
  config: Record<string, unknown>;
  is_active: boolean;
}

export interface InvoiceDocumentField {
  id: string;
  section_id: string;
  field_key: string;
  display_order: number;
  group_label: string | null;
  column_label: string;
  field_ref: string | null;
  formula: string | null;
  value_type: FieldValueType;
  number_format: string | null;
  is_frozen: boolean;
  is_bold: boolean;
  is_total_highlight: boolean;
  is_hidden: boolean; // scope 계산에는 포함되지만 자기 행/열로는 출력하지 않음(수식 전용 중간 필드)
  width_hint: number | null;
}

export interface InvoiceDocumentTemplateWithSections extends InvoiceDocumentTemplate {
  sections: (InvoiceDocumentSection & { fields: InvoiceDocumentField[] })[];
}

export interface ResolvedCell {
  fieldKey: string;
  columnLabel: string;
  groupLabel: string | null;
  valueType: FieldValueType;
  value: number | string;
  isFrozen: boolean;
  isBold: boolean;
  isTotalHighlight: boolean;
  numberFormat: string | null;
}

// row_table: 한 행 = 한 컨텍스트(선원/실비 건 등), 각 필드가 그 행의 한 열.
export type ResolvedRow = ResolvedCell[];

// matrix_table: 한 행 = 한 필드(예: "대리점비"), 각 열 = 한 컨텍스트(선박). DETAIL_GROUPS와
// 동일한 모양.
export interface ResolvedMatrixRow {
  fieldKey: string;
  columnLabel: string;
  groupLabel: string | null;
  valueType: FieldValueType;
  values: (number | string)[];
  total: number;
  isBold: boolean;
  isTotalHighlight: boolean;
  numberFormat: string | null;
}
