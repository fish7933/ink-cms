import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/InvoiceTemplateEditorPage/en.json';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { usePermissions } from '@/hooks/usePermissions';
import { getCompanies } from '@/lib/store';
import type { Company } from '@/types/models';
import { getFieldRegistryManifest } from '@/services/invoice-fields/registry';
import { invoiceTemplateService } from '@/services/invoice-template.service';
import type { FieldManifestEntry } from '@/services/invoice-fields/types';
import {
  TemplateSectionsEditor, blankSection, validateSections, toSectionInputs, fromExistingSections,
  type DraftSection,
} from '@/components/invoice-template/TemplateSectionsEditor';

i18n.addResourceBundle('en', 'InvoiceTemplateEditorPage', en, true, true);

// 새 템플릿을 처음부터 손으로 만들거나(/invoice-document-templates/new?owner=...), 기존
// 템플릿을 수정할 때(/invoice-document-templates/:id/edit) 똑같이 쓰는 화면 — AI 초안
// 검토 화면과 같은 TemplateSectionsEditor를 그대로 재사용한다(결국 같은 데이터 모양).
export default function InvoiceTemplateEditorPage() {
  const { t } = useTranslation('InvoiceTemplateEditorPage');
  const { toast } = useToast();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { activeTabId, closeTab } = useTabContext();
  const permissions = usePermissions('invoice_document_templates');
  const isEdit = !!id;

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [ownerId, setOwnerId] = useState(searchParams.get('owner') || '');
  const [templateName, setTemplateName] = useState('');
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [availableFields, setAvailableFields] = useState<FieldManifestEntry[]>([]);
  const [sections, setSections] = useState<DraftSection[]>([blankSection(0)]);

  useEffect(() => {
    getCompanies().then(setCompanies).catch(console.error);
    getFieldRegistryManifest().then(setAvailableFields).catch(console.error);
  }, []);

  useEffect(() => {
    if (!isEdit) return;
    invoiceTemplateService.getTemplateById(id!).then(tpl => {
      if (!tpl) {
        toast({ title: t('템플릿을 찾을 수 없습니다.'), variant: 'destructive' });
        finish();
        return;
      }
      setOwnerId(tpl.owner_id || '');
      setTemplateName(tpl.name);
      setStatus(tpl.status);
      const sorted = [...tpl.sections].sort((a, b) => a.display_order - b.display_order);
      setSections(fromExistingSections(sorted));
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const finish = () => {
    if (activeTabId) closeTab(activeTabId);
    else navigate('/invoice-document-templates');
  };

  if (!permissions.loading && !permissions.canCreate) {
    navigate('/invoice-document-templates');
    return null;
  }
  if (loading) {
    return <div className="flex items-center justify-center h-64"><p className="text-sm text-gray-500">{t('불러오는 중...')}</p></div>;
  }

  const handleSave = async (publish: boolean) => {
    if (!ownerId) { toast({ title: t('선주를 선택하세요.'), variant: 'destructive' }); return; }
    if (!templateName.trim()) { toast({ title: t('템플릿 이름을 입력하세요.'), variant: 'destructive' }); return; }
    const err = validateSections(sections);
    if (err) { toast({ title: err, variant: 'destructive' }); return; }
    setSaving(true);
    try {
      let templateId = id;
      if (isEdit) {
        const ok = await invoiceTemplateService.updateTemplateMeta(templateId!, { name: templateName, owner_id: ownerId });
        if (!ok) throw new Error('템플릿 정보 저장 실패');
      } else {
        const created = await invoiceTemplateService.createTemplate({ owner_id: ownerId, name: templateName, source: 'manual' });
        if (!created) throw new Error('템플릿 생성 실패');
        templateId = created.id;
      }
      const ok = await invoiceTemplateService.saveTemplateStructure(templateId!, toSectionInputs(sections));
      if (!ok) throw new Error('섹션/필드 저장 실패');
      if (publish) {
        const published = await invoiceTemplateService.publishTemplate(templateId!);
        if (!published) throw new Error('발행 실패');
      }
      toast({ title: publish ? t('템플릿을 저장하고 발행했습니다.') : t('템플릿을 저장했습니다.') });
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
        <FileText className="w-5 h-5 text-muted-foreground" />
        {isEdit ? t('청구서 템플릿 수정') : t('청구서 템플릿 만들기')}
      </h1>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t('기본 정보')}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-4 flex-wrap">
            <div className="space-y-1.5">
              <Label>{t('선주')}</Label>
              <Select value={ownerId} onValueChange={v => {
                setOwnerId(v);
                if (!isEdit && !templateName) {
                  const name = companies.find(c => c.id === v)?.name || '';
                  setTemplateName(name ? `${name} 관리비 청구서` : '');
                }
              }}>
                <SelectTrigger className="h-9 w-64"><SelectValue placeholder={t('선주 선택')} /></SelectTrigger>
                <SelectContent>
                  {companies.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 flex-1 min-w-[240px]">
              <Label>{t('템플릿 이름')}</Label>
              <Input value={templateName} onChange={e => setTemplateName(e.target.value)} className="h-9" />
            </div>
            {isEdit && (
              <div className="space-y-1.5">
                <Label>{t('상태')}</Label>
                <div className="h-9 flex items-center text-sm text-gray-600">{status === 'published' ? t('발행됨') : t('임시저장')}</div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <TemplateSectionsEditor sections={sections} onChange={setSections} availableFields={availableFields} />

      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" onClick={finish} disabled={saving}>{t('취소')}</Button>
        <Button variant="outline" onClick={() => handleSave(false)} disabled={saving}>{t('임시저장')}</Button>
        <Button onClick={() => handleSave(true)} disabled={saving}>{saving ? t('저장 중...') : t('저장 후 발행')}</Button>
      </div>
    </div>
  );
}
