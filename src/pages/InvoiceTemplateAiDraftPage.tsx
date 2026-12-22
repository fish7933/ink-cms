import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/InvoiceTemplateAiDraftPage/en.json';
import { Upload, Sparkles, AlertTriangle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { usePermissions } from '@/hooks/usePermissions';
import { supabase } from '@/lib/supabase';
import { getCompanies } from '@/lib/store';
import type { Company } from '@/types/models';
import { getFieldRegistryManifest } from '@/services/invoice-fields/registry';
import { invoiceTemplateService } from '@/services/invoice-template.service';
import type { FieldManifestEntry, RowContext, SectionType } from '@/services/invoice-fields/types';
import {
  TemplateSectionsEditor, SECTION_TYPES, ROW_CONTEXTS, NO_FIELD, LITERAL, slugFromIndex, validateSections, toSectionInputs,
  type DraftSection,
} from '@/components/invoice-template/TemplateSectionsEditor';

i18n.addResourceBundle('en', 'InvoiceTemplateAiDraftPage', en, true, true);

type Step = 'upload' | 'review';

interface AiDraftColumn { group_label: string; column_label: string; matched_field_key: string; derivation_note: string; literal_value: string }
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

// AI가 제안한 section_type/row_context 문자열이 우리 enum 밖이면 가장 무난한 기본값으로
// 떨어뜨린다(모델이 과업을 벗어난 값을 적을 수 있음).
function coerceSectionType(v: string): SectionType {
  return (SECTION_TYPES as string[]).includes(v) ? (v as SectionType) : 'row_table';
}
function coerceRowContext(v: string): RowContext {
  return (ROW_CONTEXTS as string[]).includes(v) ? (v as RowContext) : 'ship_summary';
}

// 선주와 템플릿은 더 이상 1:1로 묶이지 않는다(사용자 요청 2026-12-22 — 하나마린 청구서를
// 보고 만든 초안이라도 KSS 템플릿에 배정될 수 있어야 함). 여기서 고르는 "선주"는 템플릿
// 이름을 채우는 힌트 + "발행 후 바로 이 선주에게 배정"이라는 편의 기능일 뿐, 템플릿 자체에는
// 선주 정보가 전혀 저장되지 않는다 — 실제 배정은 언제든 "템플릿 할당" 탭에서 다시 바꿀 수 있다.
export default function InvoiceTemplateAiDraftPage() {
  const { t } = useTranslation('InvoiceTemplateAiDraftPage');
  const { toast } = useToast();
  const navigate = useNavigate();
  const { activeTabId, closeTab } = useTabContext();
  const permissions = usePermissions('invoice_document_templates');

  const [step, setStep] = useState<Step>('upload');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [referenceOwnerId, setReferenceOwnerId] = useState('');
  const [assignAfterPublish, setAssignAfterPublish] = useState(true);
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
    else navigate('/invoice-document-templates');
  };

  if (!permissions.loading && !permissions.canCreate) {
    navigate('/invoice-document-templates');
    return null;
  }

  const runDraft = async () => {
    if (!file) return;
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
        const validFieldKeys = new Set(availableFields.filter(f => f.context === rowContext).map(f => f.key));
        return {
          section_key: `section_${si}`,
          title: s.section_title || `섹션 ${si + 1}`,
          section_type: coerceSectionType(s.section_type),
          row_context: rowContext,
          columns: s.columns.map((c, ci) => {
            const matched = c.matched_field_key && validFieldKeys.has(c.matched_field_key) ? c.matched_field_key : '';
            const matchedField = availableFields.find(f => f.key === matched);
            const isLiteral = !matched && !!c.literal_value?.trim();
            return {
              field_key: slugFromIndex(si, ci),
              column_label: c.column_label || `열 ${ci + 1}`,
              group_label: c.group_label || '',
              field_ref: matched || (isLiteral ? LITERAL : NO_FIELD),
              formula: '',
              literal_value: isLiteral ? c.literal_value.trim() : '',
              value_type: matchedField?.valueType || (isLiteral ? 'text' : 'number'),
              number_format: '',
              is_frozen: false,
              is_bold: false,
              is_total_highlight: false,
              is_hidden: false,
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

  const handleSave = async (publish: boolean) => {
    if (!templateName.trim()) { toast({ title: t('템플릿 이름을 입력하세요.'), variant: 'destructive' }); return; }
    const err = validateSections(sections);
    if (err) { toast({ title: err, variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const template = await invoiceTemplateService.createTemplate({ name: templateName, source: 'ai_draft' });
      if (!template) throw new Error('템플릿 생성 실패');
      const ok = await invoiceTemplateService.saveTemplateStructure(template.id, toSectionInputs(sections));
      if (!ok) throw new Error('섹션/필드 저장 실패');
      if (publish) {
        const published = await invoiceTemplateService.publishTemplate(template.id);
        if (!published) throw new Error('발행 실패');
        if (referenceOwnerId && assignAfterPublish) {
          await invoiceTemplateService.assignTemplateToOwner(referenceOwnerId, template.id);
        }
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
          <CardHeader className="pb-3"><CardTitle className="text-base">{t('청구서 샘플을 올리세요')}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t('참고 선주 (선택)')}</Label>
              <Select value={referenceOwnerId} onValueChange={v => {
                setReferenceOwnerId(v);
                const name = companies.find(c => c.id === v)?.name || '';
                if (!templateName) setTemplateName(name ? `${name} 관리비 청구서` : '');
              }}>
                <SelectTrigger className="h-9"><SelectValue placeholder={t('선주 선택')} /></SelectTrigger>
                <SelectContent>
                  {companies.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-gray-400">{t('템플릿 이름 채우기/발행 후 자동 배정에만 쓰이고, 템플릿 자체에는 저장되지 않습니다.')}</p>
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
              <Button onClick={runDraft} disabled={!file || drafting} className="gap-1.5">
                {drafting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {drafting ? t('AI가 분석 중입니다...') : t('AI로 초안 제안받기')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          <TemplateSectionsEditor sections={sections} onChange={setSections} availableFields={availableFields} unmappedNotes={unmappedNotes} />
          {referenceOwnerId && (
            <label className="flex items-center gap-2 text-sm text-gray-600">
              <Checkbox checked={assignAfterPublish} onCheckedChange={v => setAssignAfterPublish(!!v)} />
              {t('발행 시 {{owner}}에 바로 배정', { owner: companies.find(c => c.id === referenceOwnerId)?.name || '' })}
            </label>
          )}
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
