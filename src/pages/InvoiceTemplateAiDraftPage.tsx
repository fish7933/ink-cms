import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/InvoiceTemplateAiDraftPage/en.json';
import { Upload, Sparkles, AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { usePermissions } from '@/hooks/usePermissions';
import { supabase } from '@/lib/supabase';
import { getCompanies } from '@/lib/store';
import type { Company } from '@/types/models';
import { getFieldRegistryManifest } from '@/services/invoice-fields/registry';
import { invoiceTemplateService, type SectionInput } from '@/services/invoice-template.service';
import type { FieldManifestEntry, FieldValueType, RowContext, SectionType } from '@/services/invoice-fields/types';

i18n.addResourceBundle('en', 'InvoiceTemplateAiDraftPage', en, true, true);

type Step = 'upload' | 'review';

const SECTION_TYPES: SectionType[] = ['cover_summary', 'row_table', 'matrix_table'];
const ROW_CONTEXTS: RowContext[] = ['ship_summary', 'crew_salary_row', 'actual_cost_entry', 'fleet_group', 'ship_totals'];
const NO_FIELD = '__none__';

interface DraftColumn {
  field_key: string;
  column_label: string;
  group_label: string;
  field_ref: string; // NO_FIELD면 formula를 쓴다는 뜻
  formula: string;
  value_type: FieldValueType;
  number_format: string;
  is_frozen: boolean;
  is_bold: boolean;
  is_total_highlight: boolean;
  ai_note: string; // AI의 derivation_note — formula를 직접 입력할 때 참고용 힌트, 저장 안 됨
}

interface DraftSection {
  section_key: string;
  title: string;
  section_type: SectionType;
  row_context: RowContext;
  columns: DraftColumn[];
}

interface AiDraftColumn { group_label: string; column_label: string; matched_field_key: string; derivation_note: string }
interface AiDraftSection { section_title: string; section_type: string; row_context: string; columns: AiDraftColumn[] }
interface AiDraftResult { sections: AiDraftSection[]; unmapped_notes: string[] }

const fileToBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result as ArrayBuffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      resolve(btoa(binary));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });

function slugFromIndex(sectionIdx: number, colIdx: number): string {
  return `col_${sectionIdx}_${colIdx}`;
}

// 이 선주가 AI 샘플에서 처음 등장하는지와 무관하게, 제안된 section_type/row_context 문자열이
// 우리 enum 밖이면 가장 무난한 기본값으로 떨어뜨린다(모델이 과업을 벗어난 값을 적을 수 있음).
function coerceSectionType(v: string): SectionType {
  return (SECTION_TYPES as string[]).includes(v) ? (v as SectionType) : 'row_table';
}
function coerceRowContext(v: string): RowContext {
  return (ROW_CONTEXTS as string[]).includes(v) ? (v as RowContext) : 'ship_summary';
}

export default function InvoiceTemplateAiDraftPage() {
  const { t } = useTranslation('InvoiceTemplateAiDraftPage');
  const { toast } = useToast();
  const navigate = useNavigate();
  const { activeTabId, closeTab } = useTabContext();
  const permissions = usePermissions('management_fee_templates');

  const [step, setStep] = useState<Step>('upload');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [ownerId, setOwnerId] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availableFields, setAvailableFields] = useState<FieldManifestEntry[]>([]);
  const [sections, setSections] = useState<DraftSection[]>([]);
  const [unmappedNotes, setUnmappedNotes] = useState<string[]>([]);

  useEffect(() => {
    getCompanies().then(setCompanies).catch(console.error);
    getFieldRegistryManifest().then(setAvailableFields).catch(console.error);
  }, []);

  const finish = () => {
    if (activeTabId) closeTab(activeTabId);
    else navigate('/management-fee/templates');
  };

  if (!permissions.loading && !permissions.canCreate) {
    navigate('/management-fee/templates');
    return null;
  }

  const fieldsFor = (rowContext: RowContext) => availableFields.filter(f => f.context === rowContext);

  const runDraft = async () => {
    if (!file || !ownerId) return;
    setDrafting(true);
    setError(null);
    try {
      const fileBase64 = await fileToBase64(file);
      const { data: res, error: fnError } = await supabase.functions.invoke('draft-invoice-template', {
        body: { fileName: file.name, mimeType: file.type, fileBase64, availableFields },
      });
      if (fnError) throw fnError;
      if (res?.error) throw new Error(res.error);
      const result = res?.data as AiDraftResult;

      const draftSections: DraftSection[] = result.sections.map((s, si) => {
        const rowContext = coerceRowContext(s.row_context);
        const validFieldKeys = new Set(fieldsFor(rowContext).map(f => f.key));
        return {
          section_key: `section_${si}`,
          title: s.section_title || `섹션 ${si + 1}`,
          section_type: coerceSectionType(s.section_type),
          row_context: rowContext,
          columns: s.columns.map((c, ci) => {
            const matched = c.matched_field_key && validFieldKeys.has(c.matched_field_key) ? c.matched_field_key : '';
            const matchedField = availableFields.find(f => f.key === matched);
            return {
              field_key: slugFromIndex(si, ci),
              column_label: c.column_label || `열 ${ci + 1}`,
              group_label: c.group_label || '',
              field_ref: matched || NO_FIELD,
              formula: '',
              value_type: matchedField?.valueType || 'number',
              number_format: '',
              is_frozen: false,
              is_bold: false,
              is_total_highlight: false,
              ai_note: c.derivation_note || '',
            };
          }),
        };
      });
      setSections(draftSections);
      setUnmappedNotes(result.unmapped_notes || []);
      setStep('review');
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrafting(false);
    }
  };

  const updateSection = (si: number, patch: Partial<DraftSection>) => {
    setSections(prev => prev.map((s, i) => i === si ? { ...s, ...patch } : s));
  };
  const updateColumn = (si: number, ci: number, patch: Partial<DraftColumn>) => {
    setSections(prev => prev.map((s, i) => i !== si ? s : { ...s, columns: s.columns.map((c, j) => j === ci ? { ...c, ...patch } : c) }));
  };
  const addColumn = (si: number) => {
    setSections(prev => prev.map((s, i) => i !== si ? s : {
      ...s,
      columns: [...s.columns, {
        field_key: slugFromIndex(si, s.columns.length), column_label: '', group_label: '', field_ref: NO_FIELD,
        formula: '', value_type: 'number', number_format: '', is_frozen: false, is_bold: false, is_total_highlight: false, ai_note: '',
      }],
    }));
  };
  const removeColumn = (si: number, ci: number) => {
    setSections(prev => prev.map((s, i) => i !== si ? s : { ...s, columns: s.columns.filter((_, j) => j !== ci) }));
  };
  const addSection = () => {
    setSections(prev => [...prev, { section_key: `section_${prev.length}`, title: '', section_type: 'row_table', row_context: 'ship_summary', columns: [] }]);
  };
  const removeSection = (si: number) => {
    setSections(prev => prev.filter((_, i) => i !== si));
  };

  const validate = (): string | null => {
    if (!templateName.trim()) return t('템플릿 이름을 입력하세요.');
    if (sections.length === 0) return t('섹션이 하나도 없습니다.');
    for (const s of sections) {
      if (!s.title.trim()) return t('모든 섹션에 제목이 있어야 합니다.');
      for (const c of s.columns) {
        if (c.field_ref === NO_FIELD && !c.formula.trim()) {
          return t('"{{label}}" 열은 필드 매칭 또는 수식 중 하나가 있어야 합니다.', { label: c.column_label || s.title });
        }
      }
    }
    return null;
  };

  const toSectionInputs = (): SectionInput[] => sections.map((s, si) => ({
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
      field_ref: c.field_ref === NO_FIELD ? null : c.field_ref,
      formula: c.field_ref === NO_FIELD ? c.formula.trim() : null,
      value_type: c.value_type,
      number_format: c.number_format || null,
      is_frozen: c.is_frozen,
      is_bold: c.is_bold,
      is_total_highlight: c.is_total_highlight,
      is_hidden: false,
      width_hint: null,
    })),
  }));

  const handleSave = async (publish: boolean) => {
    const err = validate();
    if (err) { toast({ title: err, variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const template = await invoiceTemplateService.createTemplate({ owner_id: ownerId, name: templateName, source: 'ai_draft' });
      if (!template) throw new Error('템플릿 생성 실패');
      const ok = await invoiceTemplateService.saveTemplateStructure(template.id, toSectionInputs());
      if (!ok) throw new Error('섹션/필드 저장 실패');
      if (publish) {
        const published = await invoiceTemplateService.publishTemplate(template.id);
        if (!published) throw new Error('발행 실패');
      }
      toast({ title: publish ? t('템플릿을 저장하고 발행했습니다.') : t('템플릿을 임시저장했습니다.') });
      finish();
    } catch (e) {
      console.error(e);
      toast({ title: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-4 lg:px-6 py-4 space-y-4">
      <h1 className="text-xl font-bold flex items-center gap-2">
        <Sparkles className="w-5 h-5 text-muted-foreground" />{t('AI로 청구서 템플릿 초안 만들기')}
      </h1>

      {step === 'upload' && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">{t('선주와 청구서 샘플을 선택하세요')}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t('선주')}</Label>
              <Select value={ownerId} onValueChange={v => {
                setOwnerId(v);
                const name = companies.find(c => c.id === v)?.name || '';
                if (!templateName) setTemplateName(name ? `${name} 관리비 청구서` : '');
              }}>
                <SelectTrigger className="h-9"><SelectValue placeholder={t('선주 선택')} /></SelectTrigger>
                <SelectContent>
                  {companies.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t('템플릿 이름')}</Label>
              <Input value={templateName} onChange={e => setTemplateName(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1.5">
              <Label>{t('청구서 샘플 파일 (엑셀 또는 PDF)')}</Label>
              <label className="flex items-center gap-2 border border-dashed rounded-md px-3 py-6 cursor-pointer hover:bg-gray-50 justify-center">
                <Upload className="w-4 h-4 text-gray-400" />
                <span className="text-sm text-gray-600">{file ? file.name : t('파일을 선택하세요')}</span>
                <input type="file" className="hidden" accept=".xlsx,.xls,.pdf" onChange={e => setFile(e.target.files?.[0] || null)} />
              </label>
            </div>
            {error && (
              <div className="flex items-start gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md p-3">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />{error}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={finish}>{t('취소')}</Button>
              <Button onClick={runDraft} disabled={!file || !ownerId || drafting} className="gap-1.5">
                {drafting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {drafting ? t('AI가 분석 중입니다...') : t('AI로 초안 제안받기')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          {unmappedNotes.length > 0 && (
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
                            {options.map(f => <SelectItem key={f.key} value={f.key}>{f.label} ({f.key})</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <label className="flex items-center gap-1 text-xs"><Checkbox checked={col.is_frozen} onCheckedChange={v => updateColumn(si, ci, { is_frozen: !!v })} />{t('고정')}</label>
                        <label className="flex items-center gap-1 text-xs"><Checkbox checked={col.is_bold} onCheckedChange={v => updateColumn(si, ci, { is_bold: !!v })} />{t('굵게')}</label>
                        <label className="flex items-center gap-1 text-xs"><Checkbox checked={col.is_total_highlight} onCheckedChange={v => updateColumn(si, ci, { is_total_highlight: !!v })} />{t('합계강조')}</label>
                        <Button size="sm" variant="ghost" className="h-8 text-red-600" onClick={() => removeColumn(si, ci)}><Trash2 className="w-3.5 h-3.5" /></Button>
                      </div>
                      {col.field_ref === NO_FIELD && (
                        <div className="pl-[88px] space-y-1">
                          {col.ai_note && <div className="text-[11px] text-blue-700 bg-blue-50 rounded px-2 py-1">{t('AI 힌트')}: {col.ai_note}</div>}
                          <Textarea value={col.formula} onChange={e => updateColumn(si, ci, { formula: e.target.value })} placeholder={t('수식 — 이 섹션의 앞선 열들의 field_key를 사용 (예: col_{{si}}_0 + col_{{si}}_1)', { si })} className="h-8 min-h-8 text-xs font-mono" />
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

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setStep('upload')} disabled={saving}>{t('다시 업로드')}</Button>
            <Button variant="outline" onClick={() => handleSave(false)} disabled={saving}>{t('임시저장')}</Button>
            <Button onClick={() => handleSave(true)} disabled={saving}>{saving ? t('저장 중...') : t('저장 후 발행')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
