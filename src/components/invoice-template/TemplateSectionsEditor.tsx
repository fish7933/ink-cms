import { Plus, Trash2, AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/components/TemplateSectionsEditor/en.json';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { FieldManifestEntry, FieldValueType, RowContext, SectionType } from '@/services/invoice-fields/types';
import { LITERAL_FIELD_PREFIX } from '@/services/invoice-fields/registry';
import type { SectionInput } from '@/services/invoice-template.service';
i18n.addResourceBundle('en', 'TemplateSectionsEditor', en, true, true);

// 수동 편집기(InvoiceTemplateEditorPage)와 AI 초안 검토 화면(InvoiceTemplateAiDraftPage)이
// 똑같은 섹션/필드 편집 UI를 쓴다 — 둘 다 결국 같은 SectionInput[] 모양으로 저장되므로, 편집
// 화면이 둘로 갈라져서 서로 다른 방식으로 발전하는 걸 막는다.
export const SECTION_TYPES: SectionType[] = ['cover_summary', 'row_table', 'matrix_table'];
export const ROW_CONTEXTS: RowContext[] = ['ship_summary', 'crew_salary_row', 'actual_cost_entry', 'fleet_group', 'ship_totals'];
export const NO_FIELD = '__none__';
// 원본 문서의 열이 데이터도, 다른 열의 수식도 아니라 모든 행에서 항상 같은 고정된 문자(예:
// "X" 표시)일 뿐인 경우를 위한 세 번째 선택지(사용자 지적 2026-12-22) — registry.ts의
// `literal:<값>` field_ref로 저장된다.
export const LITERAL = '__literal__';

export interface DraftColumn {
  field_key: string;
  column_label: string;
  group_label: string;
  field_ref: string; // NO_FIELD면 formula, LITERAL이면 literal_value를 쓴다는 뜻
  formula: string;
  literal_value: string;
  value_type: FieldValueType;
  number_format: string;
  is_frozen: boolean;
  is_bold: boolean;
  is_total_highlight: boolean;
  is_hidden: boolean; // 수식 전용 중간 필드 — scope 계산에는 쓰이지만 자기 행/열로는 출력 안 됨
  ai_note: string; // AI의 derivation_note — formula를 직접 입력할 때 참고용 힌트, 저장 안 됨
}

export interface DraftSection {
  section_key: string;
  title: string;
  section_type: SectionType;
  row_context: RowContext;
  columns: DraftColumn[];
}

export function slugFromIndex(sectionIdx: number, colIdx: number): string {
  return `col_${sectionIdx}_${colIdx}`;
}

export function blankSection(index: number): DraftSection {
  return { section_key: `section_${index}`, title: '', section_type: 'row_table', row_context: 'ship_summary', columns: [] };
}

export function blankColumn(sectionIdx: number, colIdx: number): DraftColumn {
  return {
    field_key: slugFromIndex(sectionIdx, colIdx), column_label: '', group_label: '', field_ref: NO_FIELD,
    formula: '', literal_value: '', value_type: 'number', number_format: '', is_frozen: false, is_bold: false, is_total_highlight: false, is_hidden: false, ai_note: '',
  };
}

// DraftSection[] -> invoiceTemplateService.saveTemplateStructure가 받는 모양으로 변환.
// AI 초안 검토 화면과 수동 편집기가 저장 직전에 똑같이 쓴다.
export function toSectionInputs(sections: DraftSection[]): SectionInput[] {
  return sections.map((s, si) => ({
    section_key: s.section_key,
    title: s.title,
    section_type: s.section_type,
    row_context: s.row_context,
    display_order: si,
    config: {},
    is_active: true,
    fields: s.columns.map((c, ci) => ({
      field_key: c.field_key,
      display_order: ci,
      group_label: c.group_label || null,
      column_label: c.column_label,
      field_ref: c.field_ref === NO_FIELD ? null : c.field_ref === LITERAL ? `${LITERAL_FIELD_PREFIX}${c.literal_value}` : c.field_ref,
      formula: c.field_ref === NO_FIELD ? c.formula.trim() : null,
      value_type: c.value_type,
      number_format: c.number_format || null,
      is_frozen: c.is_frozen,
      is_bold: c.is_bold,
      is_total_highlight: c.is_total_highlight,
      is_hidden: c.is_hidden,
      width_hint: null,
    })),
  }));
}

// template.sections(DB에서 읽어온 모양) -> DraftSection[] — 수동 편집기가 기존 템플릿을
// 불러와 이 편집 UI의 state로 바꿀 때 쓴다.
export function fromExistingSections(sections: { section_key: string; title: string; section_type: SectionType; row_context: RowContext; fields: { field_key: string; column_label: string; group_label: string | null; field_ref: string | null; formula: string | null; value_type: FieldValueType; number_format: string | null; is_frozen: boolean; is_bold: boolean; is_total_highlight: boolean; is_hidden: boolean; display_order: number }[] }[]): DraftSection[] {
  return sections.map(s => ({
    section_key: s.section_key,
    title: s.title,
    section_type: s.section_type,
    row_context: s.row_context,
    columns: [...s.fields].sort((a, b) => a.display_order - b.display_order).map(f => {
      const isLiteral = !!f.field_ref?.startsWith(LITERAL_FIELD_PREFIX);
      return {
        field_key: f.field_key,
        column_label: f.column_label,
        group_label: f.group_label || '',
        field_ref: isLiteral ? LITERAL : (f.field_ref || NO_FIELD),
        formula: f.formula || '',
        literal_value: isLiteral ? f.field_ref!.slice(LITERAL_FIELD_PREFIX.length) : '',
        value_type: f.value_type,
        number_format: f.number_format || '',
        is_frozen: f.is_frozen,
        is_bold: f.is_bold,
        is_total_highlight: f.is_total_highlight,
        is_hidden: f.is_hidden,
        ai_note: '',
      };
    }),
  }));
}

export function validateSections(sections: DraftSection[]): string | null {
  if (sections.length === 0) return '섹션이 하나도 없습니다.';
  for (const s of sections) {
    if (!s.title.trim()) return '모든 섹션에 제목이 있어야 합니다.';
    for (const c of s.columns) {
      if (c.field_ref === NO_FIELD && !c.formula.trim()) {
        return `"${c.column_label || s.title}" 열은 필드 매칭, 수식, 고정값 중 하나가 있어야 합니다.`;
      }
      if (c.field_ref === LITERAL && !c.literal_value.trim()) {
        return `"${c.column_label || s.title}" 열의 고정값을 입력하세요.`;
      }
    }
  }
  return null;
}

interface TemplateSectionsEditorProps {
  sections: DraftSection[];
  onChange: (sections: DraftSection[]) => void;
  availableFields: FieldManifestEntry[];
  unmappedNotes?: string[];
}

export function TemplateSectionsEditor({ sections, onChange, availableFields, unmappedNotes }: TemplateSectionsEditorProps) {
  const { t } = useTranslation('TemplateSectionsEditor');
  const fieldsFor = (rowContext: RowContext) => availableFields.filter(f => f.context === rowContext);

  const updateSection = (si: number, patch: Partial<DraftSection>) => {
    onChange(sections.map((s, i) => i === si ? { ...s, ...patch } : s));
  };
  const updateColumn = (si: number, ci: number, patch: Partial<DraftColumn>) => {
    onChange(sections.map((s, i) => i !== si ? s : { ...s, columns: s.columns.map((c, j) => j === ci ? { ...c, ...patch } : c) }));
  };
  const addColumn = (si: number) => {
    onChange(sections.map((s, i) => i !== si ? s : { ...s, columns: [...s.columns, blankColumn(si, s.columns.length)] }));
  };
  const removeColumn = (si: number, ci: number) => {
    onChange(sections.map((s, i) => i !== si ? s : { ...s, columns: s.columns.filter((_, j) => j !== ci) }));
  };
  const addSection = () => onChange([...sections, blankSection(sections.length)]);
  const removeSection = (si: number) => onChange(sections.filter((_, i) => i !== si));

  return (
    <div className="space-y-4">
      {unmappedNotes && unmappedNotes.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-md p-3 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
            <AlertTriangle className="w-3.5 h-3.5" />{t('AI가 매칭하지 못한 부분')}
          </div>
          <ul className="text-xs text-amber-900 list-disc list-inside space-y-0.5">
            {unmappedNotes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        </div>
      )}

      {sections.map((section, si) => (
        <Card key={section.section_key}>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Input value={section.title} onChange={e => updateSection(si, { title: e.target.value })} className="h-8 w-56 font-semibold" placeholder={t('섹션 제목')} />
              <Select value={section.section_type} onValueChange={v => updateSection(si, { section_type: v as SectionType })}>
                <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cover_summary">cover_summary</SelectItem>
                  <SelectItem value="row_table">row_table</SelectItem>
                  <SelectItem value="matrix_table">matrix_table</SelectItem>
                </SelectContent>
              </Select>
              <Select value={section.row_context} onValueChange={v => updateSection(si, { row_context: v as RowContext })}>
                <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ROW_CONTEXTS.map(rc => <SelectItem key={rc} value={rc}>{rc}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button size="sm" variant="ghost" className="h-8 text-red-600 ml-auto" onClick={() => removeSection(si)}>
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {section.columns.map((col, ci) => {
              const options = fieldsFor(section.row_context);
              return (
                <div key={ci} className="border rounded-md p-2.5 space-y-2 bg-gray-50/50">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-mono text-gray-400 w-20 shrink-0">{col.field_key}</span>
                    <Input value={col.column_label} onChange={e => updateColumn(si, ci, { column_label: e.target.value })} placeholder={t('열 이름')} className="h-8 flex-1 min-w-[140px]" />
                    {section.section_type === 'matrix_table' && (
                      <Input value={col.group_label} onChange={e => updateColumn(si, ci, { group_label: e.target.value })} placeholder={t('그룹')} className="h-8 w-28" />
                    )}
                    <Select value={col.field_ref} onValueChange={v => updateColumn(si, ci, { field_ref: v })}>
                      <SelectTrigger className="h-8 w-56 text-xs"><SelectValue placeholder={t('필드 선택')} /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_FIELD}>{t('— 수식으로 계산 —')}</SelectItem>
                        <SelectItem value={LITERAL}>{t('— 고정값 입력 —')}</SelectItem>
                        {options.map(f => <SelectItem key={f.key} value={f.key}>{f.label} ({f.key})</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <label className="flex items-center gap-1 text-xs"><Checkbox checked={col.is_frozen} onCheckedChange={v => updateColumn(si, ci, { is_frozen: !!v })} />{t('고정')}</label>
                    <label className="flex items-center gap-1 text-xs"><Checkbox checked={col.is_bold} onCheckedChange={v => updateColumn(si, ci, { is_bold: !!v })} />{t('굵게')}</label>
                    <label className="flex items-center gap-1 text-xs"><Checkbox checked={col.is_total_highlight} onCheckedChange={v => updateColumn(si, ci, { is_total_highlight: !!v })} />{t('합계강조')}</label>
                    <label className="flex items-center gap-1 text-xs" title={t('수식에서만 쓰고 화면/엑셀에는 이 열 자체를 표시하지 않음')}><Checkbox checked={col.is_hidden} onCheckedChange={v => updateColumn(si, ci, { is_hidden: !!v })} />{t('숨김')}</label>
                    <Button size="sm" variant="ghost" className="h-8 text-red-600" onClick={() => removeColumn(si, ci)}><Trash2 className="w-3.5 h-3.5" /></Button>
                  </div>
                  {col.field_ref === NO_FIELD && (
                    <div className="pl-[88px] space-y-1">
                      {col.ai_note && <div className="text-[11px] text-blue-700 bg-blue-50 rounded px-2 py-1">{t('AI 힌트')}: {col.ai_note}</div>}
                      <Textarea
                        value={col.formula}
                        onChange={e => updateColumn(si, ci, { formula: e.target.value })}
                        placeholder={t('수식 — 이 섹션의 앞선 열들의 field_key를 사용 (예: col_{{si}}_0 + col_{{si}}_1)', { si })}
                        className="h-8 min-h-8 text-xs font-mono"
                      />
                    </div>
                  )}
                  {col.field_ref === LITERAL && (
                    <div className="pl-[88px] space-y-1">
                      {col.ai_note && <div className="text-[11px] text-blue-700 bg-blue-50 rounded px-2 py-1">{t('AI 힌트')}: {col.ai_note}</div>}
                      <Input
                        value={col.literal_value}
                        onChange={e => updateColumn(si, ci, { literal_value: e.target.value })}
                        placeholder={t('모든 행에 그대로 들어갈 고정값 (예: X)')}
                        className="h-8 text-xs w-48"
                      />
                    </div>
                  )}
                </div>
              );
            })}
            <Button size="sm" variant="outline" className="gap-1.5 h-8" onClick={() => addColumn(si)}>
              <Plus className="w-3.5 h-3.5" />{t('열 추가')}
            </Button>
          </CardContent>
        </Card>
      ))}

      <Button variant="outline" className="gap-1.5" onClick={addSection}>
        <Plus className="w-4 h-4" />{t('섹션 추가')}
      </Button>
    </div>
  );
}
