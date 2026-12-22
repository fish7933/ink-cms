// 섹션의 필드 정의(순서대로)와 해당 row_context의 데이터로 행 단위 값을 해석한다 — 웹 뷰와
// 엑셀 export가 이 함수를 똑같이 호출한다(지금은 DetailSheetView만 DETAIL_GROUPS로 선언적이고
// 나머지는 뷰/export가 각자 또 계산해서 어긋날 위험이 있던 걸 이걸로 통일).
import { resolveFieldRef, SEQUENCE_FIELD_REF, PERIOD_LABEL_FIELD_REF } from './registry';
import { evaluateFormula } from './formula';
import type { InvoiceDocumentField, ResolvedCell, ResolvedMatrixRow, ResolvedRow, RowContext } from './types';

// '_sequence'/'_period_label'은 레지스트리의 row_context별 getter로는 표현할 수 없는 "시스템
// 필드"다 — 행 위치(1부터)나 이 청구서의 청구월은 선원/실비 등의 데이터 자체가 아니라 호출부
// (페이지/export)가 알고 있는 문맥이라, periodLabel을 별도 인자로 받아 처리한다.
function resolveFieldValue(field: InvoiceDocumentField, ctx: unknown, rowContext: RowContext, scope: Record<string, number>, rowIndex: number, periodLabel: string): number | string {
  if (field.field_ref === SEQUENCE_FIELD_REF) return rowIndex + 1;
  if (field.field_ref === PERIOD_LABEL_FIELD_REF) return periodLabel;
  if (field.field_ref) {
    const descriptor = resolveFieldRef(rowContext, field.field_ref);
    return descriptor ? descriptor.get(ctx) : '';
  }
  if (field.formula) {
    return evaluateFormula(field.formula, scope);
  }
  return '';
}

// row_table — 한 컨텍스트(선원 1명, 실비 1건 등)가 한 행. 필드는 호출부에서 display_order
// 순으로 미리 정렬해서 넘겨야 한다(formula가 앞선 field_key만 참조할 수 있다는 전제).
// periodLabel은 '_period_label' 필드가 있을 때만 쓰인다(없으면 빈 문자열로 둬도 무방).
export function renderRowTableSection<T>(fields: InvoiceDocumentField[], contexts: T[], rowContext: RowContext, periodLabel = ''): ResolvedRow[] {
  return contexts.map((ctx, rowIndex) => {
    const scope: Record<string, number> = {};
    const row: ResolvedCell[] = [];
    for (const field of fields) {
      const value = resolveFieldValue(field, ctx, rowContext, scope, rowIndex, periodLabel);
      if (typeof value === 'number') scope[field.field_key] = value;
      if (field.is_hidden) continue; // 수식 전용 중간 필드 — scope엔 반영됐으니 행으로는 안 냄
      row.push({
        fieldKey: field.field_key,
        columnLabel: field.column_label,
        groupLabel: field.group_label,
        valueType: field.value_type,
        value,
        isFrozen: field.is_frozen,
        isBold: field.is_bold,
        isTotalHighlight: field.is_total_highlight,
        numberFormat: field.number_format,
      });
    }
    return row;
  });
}

// matrix_table — 한 필드(예: "대리점비")가 한 행, 각 선박(컨텍스트)이 한 열. 컨텍스트별로
// 독립된 scope를 두어, formula가 "그 선박 칸"의 앞선 필드만 참조하게 한다(DETAIL_GROUPS와
// 동일한 모양).
export function renderMatrixTableSection<T>(fields: InvoiceDocumentField[], contexts: T[], rowContext: RowContext, periodLabel = ''): ResolvedMatrixRow[] {
  const scopePerContext: Record<string, number>[] = contexts.map(() => ({}));
  const rows: ResolvedMatrixRow[] = [];
  for (const field of fields) {
    const values: (number | string)[] = contexts.map((ctx, i) => {
      const value = resolveFieldValue(field, ctx, rowContext, scopePerContext[i], i, periodLabel);
      if (typeof value === 'number') scopePerContext[i][field.field_key] = value;
      return value;
    });
    if (field.is_hidden) continue; // 수식 전용 중간 필드 — 각 열의 scope엔 반영됐으니 행으로는 안 냄
    let total = 0;
    for (const v of values) {
      if (typeof v === 'number') total += v;
    }
    rows.push({
      fieldKey: field.field_key,
      columnLabel: field.column_label,
      groupLabel: field.group_label,
      valueType: field.value_type,
      values,
      total,
      isBold: field.is_bold,
      isTotalHighlight: field.is_total_highlight,
      numberFormat: field.number_format,
    });
  }
  return rows;
}

export function sortFieldsByDisplayOrder(fields: InvoiceDocumentField[]): InvoiceDocumentField[] {
  return [...fields].sort((a, b) => a.display_order - b.display_order);
}

// row_table 하단 "전체 합계" 행 — 숫자형 컬럼만 모든 행에 걸쳐 합산한다(CrewSalaryDetailSheetView의
// grand 계산을 필드 무관하게 일반화한 버전).
export function computeRowTableTotals(rows: ResolvedRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const row of rows) {
    for (const cell of row) {
      if (typeof cell.value === 'number') {
        totals[cell.fieldKey] = (totals[cell.fieldKey] || 0) + cell.value;
      }
    }
  }
  return totals;
}
