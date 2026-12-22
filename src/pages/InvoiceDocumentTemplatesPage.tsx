import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/InvoiceDocumentTemplatesPage/en.json';
import { Plus, Sparkles, Edit2, Trash2, FileText, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { usePermissions } from '@/hooks/usePermissions';
import { getCompanies } from '@/lib/store';
import type { Company } from '@/types/models';
import { invoiceTemplateService } from '@/services/invoice-template.service';
import type { InvoiceDocumentTemplate } from '@/services/invoice-fields/types';

i18n.addResourceBundle('en', 'InvoiceDocumentTemplatesPage', en, true, true);

// 청구서 "문서 구조" 템플릿(invoice_document_templates) 전체 목록 — 선주별 수수료 요율
// 템플릿(ManagementFeeTemplatesPage)과는 별개 레이어. 모든 선주가 이 화면을 거쳐 자신의
// 템플릿을 만들고 관리하게 하는 표준 진입점(사용자 요청 2026-12-22 — "템플릿 엔진을 모든
// 선주의 표준 흐름에 통합").
export default function InvoiceDocumentTemplatesPage() {
  const { t } = useTranslation('InvoiceDocumentTemplatesPage');
  const { toast } = useToast();
  const { openNewTab } = useTabContext();
  const permissions = usePermissions('invoice_document_templates');

  const [templates, setTemplates] = useState<InvoiceDocumentTemplate[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);

  const loadTemplates = async () => {
    setLoading(true);
    try {
      setTemplates(await invoiceTemplateService.listTemplates());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTemplates();
    getCompanies().then(setCompanies).catch(console.error);
  }, []);

  const ownerName = (ownerId: string | null) => companies.find(c => c.id === ownerId)?.name || t('(미배정)');

  const handlePublishToggle = async (tpl: InvoiceDocumentTemplate) => {
    const ok = tpl.status === 'published'
      ? await invoiceTemplateService.unpublishTemplate(tpl.id)
      : await invoiceTemplateService.publishTemplate(tpl.id);
    if (!ok) { toast({ title: t('처리에 실패했습니다.'), variant: 'destructive' }); return; }
    toast({ title: tpl.status === 'published' ? t('임시저장으로 전환했습니다.') : t('발행했습니다.') });
    loadTemplates();
  };

  const handleDelete = async (tpl: InvoiceDocumentTemplate) => {
    if (!confirm(t('"{{name}}" 템플릿을 삭제하시겠습니까?', { name: tpl.name }))) return;
    const ok = await invoiceTemplateService.deleteTemplate(tpl.id);
    if (!ok) { toast({ title: t('삭제에 실패했습니다.'), variant: 'destructive' }); return; }
    toast({ title: t('삭제했습니다.') });
    loadTemplates();
  };

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="w-4 h-4 text-muted-foreground" />{t('청구서 템플릿 관리')}
            </CardTitle>
            {permissions.canCreate && (
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={loadTemplates}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5 h-8" onClick={() => openNewTab('/invoice-document-templates/ai-draft', t('청구서 양식 AI 초안'))}>
                  <Sparkles className="h-4 w-4" />{t('AI 초안')}
                </Button>
                <Button size="sm" className="gap-1.5 h-8" onClick={() => openNewTab('/invoice-document-templates/new', t('청구서 템플릿 만들기'))}>
                  <Plus className="h-4 w-4" />{t('새 템플릿')}
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {loading ? (
            <div className="text-center py-6 text-sm text-gray-500">{t('불러오는 중...')}</div>
          ) : templates.length === 0 ? (
            <div className="text-center py-6 text-sm text-gray-500">{t('등록된 청구서 템플릿이 없습니다.')}</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('선주')}</TableHead>
                  <TableHead>{t('템플릿 이름')}</TableHead>
                  <TableHead>{t('상태')}</TableHead>
                  <TableHead>{t('출처')}</TableHead>
                  <TableHead className="text-right">{t('관리')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templates.map(tpl => (
                  <TableRow key={tpl.id}>
                    <TableCell className="text-sm">{ownerName(tpl.owner_id)}</TableCell>
                    <TableCell className="text-sm font-medium">{tpl.name}</TableCell>
                    <TableCell>
                      <Badge variant={tpl.status === 'published' ? 'default' : 'secondary'} className="text-xs">
                        {tpl.status === 'published' ? t('발행됨') : t('임시저장')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-gray-500">{tpl.source === 'ai_draft' ? t('AI 초안') : t('수동')}</TableCell>
                    <TableCell className="text-right">
                      {permissions.canCreate && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs gap-1" onClick={() => openNewTab(`/invoice-document-templates/${tpl.id}/edit`, tpl.name)}>
                            <Edit2 className="h-3.5 w-3.5" />{t('수정')}
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => handlePublishToggle(tpl)}>
                            {tpl.status === 'published' ? t('임시저장 전환') : t('발행')}
                          </Button>
                          {permissions.canDelete && (
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-red-600" onClick={() => handleDelete(tpl)}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
