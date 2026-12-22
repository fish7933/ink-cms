import { renderRowTableSection, renderMatrixTableSection, sortFieldsByDisplayOrder } from '@/services/invoice-fields/render-section';
import { RowTableSectionView } from './RowTableSectionView';
import { MatrixTableSectionView } from './MatrixTableSectionView';
import type { InvoiceDocumentSection, InvoiceDocumentField, RowContext } from '@/services/invoice-fields/types';

interface InvoiceTemplateRendererSectionProps<T> {
  section: InvoiceDocumentSection & { fields: InvoiceDocumentField[] };
  contexts: T[];
  columnLabelOf?: (ctx: T) => string; // matrix_table일 때 각 컨텍스트(선박 등)의 열 머리글
  groupKeyOf?: (ctx: T) => string; // row_table일 때 선박 등으로 Fragment를 나누고 싶을 때
  emptyLabel: string;
  periodLabel?: string; // '_period_label' 필드(청구월)가 있을 때만 쓰임
}

// section_type에 따라 row_table/matrix_table 중 맞는 뷰로 분기한다 — cover_summary는 표지
// 전용 정보(레터헤드/계좌)가 섞여 있어 CoverSummarySectionView를 페이지에서 직접 쓴다.
export function InvoiceTemplateRendererSection<T>({ section, contexts, columnLabelOf, groupKeyOf, emptyLabel, periodLabel = '' }: InvoiceTemplateRendererSectionProps<T>) {
  const fields = sortFieldsByDisplayOrder(section.fields);
  const rowContext: RowContext = section.row_context;

  if (section.section_type === 'matrix_table') {
    const rows = renderMatrixTableSection(fields, contexts, rowContext, periodLabel);
    return (
      <MatrixTableSectionView
        title={section.title}
        columnLabels={contexts.map(ctx => columnLabelOf ? columnLabelOf(ctx) : '')}
        rows={rows}
        emptyLabel={emptyLabel}
      />
    );
  }

  // row_table
  const rows = renderRowTableSection(fields, contexts, rowContext, periodLabel);
  const visibleFields = fields.filter(f => !f.is_hidden);
  const config = section.config as { show_totals_row?: boolean };
  return (
    <RowTableSectionView
      title={section.title}
      fields={visibleFields}
      rows={rows}
      showTotalsRow={!!config.show_totals_row}
      groupKeyOf={groupKeyOf ? (i: number) => groupKeyOf(contexts[i]) : undefined}
      emptyLabel={emptyLabel}
    />
  );
}
