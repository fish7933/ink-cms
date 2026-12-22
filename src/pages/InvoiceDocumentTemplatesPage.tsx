import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/InvoiceDocumentTemplatesPage/en.json';
import { Plus, Sparkles, Edit2, Trash2, FileText, RefreshCw, Link2Off } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { usePermissions } from '@/hooks/usePermissions';
import { getCompanies } from '@/lib/store';
import type { Company } from '@/types/models';
import { invoiceTemplateService } from '@/services/invoice-template.service';
import type { InvoiceDocumentTemplate, InvoiceDocumentTemplateAssignment } from '@/services/invoice-fields/types';

i18n.addResourceBundle('en', 'InvoiceDocumentTemplatesPage', en, true, true);

const UNASSIGNED = '__unassigned__';

// 청구서 "문서 구조" 템플릿(invoice_document_templates) 전체 목록 — 선주별 수수료 요율
// 템플릿(ManagementFeeTemplatesPage)과는 별개 레이어. 모든 선주가 이 화면을 거쳐 자신의
// 템플릿을 만들고 관리하게 하는 표준 진입점(사용자 요청 2026-12-22 — "템플릿 엔진을 모든
// 선주의 표준 흐름에 통합"). 템플릿은 특정 선주에 묶이지 않는 재사용 가능한 양식이라
// (사용자 요청 2026-12-22 — "하나마린 청구서라 하더라도 KSS 템플릿으로 만들 수 있도록"),
// "템플릿 목록"(양식 자체 관리)과 "템플릿 할당"(선주↔템플릿 매칭)을 별도 탭으로 나눈다 —
// management_fee_templates의 템플릿 목록/할당 2탭 구조와 같은 모양.
export default function InvoiceDocumentTemplatesPage() {
  const { t } = useTranslation('InvoiceDocumentTemplatesPage');
  const { toast } = useToast();
  const { openNewTab } = useTabContext();
  const permissions = usePermissions('invoice_document_templates');
  const [searchParams] = useSearchParams();

  const [templates, setTemplates] = useState<InvoiceDocumentTemplate[]>([]);
  const [assignments, setAssignments] = useState<InvoiceDocumentTemplateAssignment[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') === 'assign' ? 'assign' : 'templates');
  const highlightOwnerId = searchParams.get('owner') || '';

  const loadAll = async () => {
    setLoading(true);
    try {
      const [tpls, assigns] = await Promise.all([invoiceTemplateService.listTemplates(), invoiceTemplateService.listAssignments()]);
      setTemplates(tpls);
      setAssignments(assigns);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    getCompanies().then(setCompanies).catch(console.error);
  }, []);

  const assignedOwnerCount = (templateId: string) => assignments.filter(a => a.template_id === templateId).length;
  const publishedTemplates = useMemo(() => templates.filter(tpl => tpl.status === 'published'), [templates]);

  const handlePublishToggle = async (tpl: InvoiceDocumentTemplate) => {
    const ok = tpl.status === 'published'
      ? await invoiceTemplateService.unpublishTemplate(tpl.id)
      : await invoiceTemplateService.publishTemplate(tpl.id);
    if (!ok) { toast({ title: t('처리에 실패했습니다.'), variant: 'destructive' }); return; }
    toast({ title: tpl.status === 'published' ? t('임시저장으로 전환했습니다.') : t('발행했습니다.') });
    loadAll();
  };

  const handleDelete = async (tpl: InvoiceDocumentTemplate) => {
    if (!confirm(t('"{{name}}" 템플릿을 삭제하시겠습니까?', { name: tpl.name }))) return;
    const ok = await invoiceTemplateService.deleteTemplate(tpl.id);
    if (!ok) { toast({ title: t('삭제에 실패했습니다.'), variant: 'destructive' }); return; }
    toast({ title: t('삭제했습니다.') });
    loadAll();
  };

  const handleAssignmentChange = async (ownerId: string, templateId: string) => {
    const ok = templateId === UNASSIGNED
      ? await invoiceTemplateService.unassignOwner(ownerId)
      : await invoiceTemplateService.assignTemplateToOwner(ownerId, templateId);
    if (!ok) { toast({ title: t('배정 처리에 실패했습니다.'), variant: 'destructive' }); return; }
    toast({ title: t('배정을 저장했습니다.') });
    loadAll();
  };

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-4">
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-9 mb-3">
          <TabsTrigger value="templates" className="text-xs">{t('템플릿 목록')}</TabsTrigger>
          <TabsTrigger value="assign" className="text-xs">{t('템플릿 할당')}</TabsTrigger>
        </TabsList>

        <TabsContent value="templates">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <FileText className="w-4 h-4 text-muted-foreground" />{t('청구서 템플릿 목록')}
                </CardTitle>
                {permissions.canCreate && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={loadAll}>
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
                      <TableHead>{t('템플릿 이름')}</TableHead>
                      <TableHead>{t('상태')}</TableHead>
                      <TableHead>{t('출처')}</TableHead>
                      <TableHead>{t('배정된 선주 수')}</TableHead>
                      <TableHead className="text-right">{t('관리')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {templates.map(tpl => (
                      <TableRow key={tpl.id}>
                        <TableCell className="text-sm font-medium">{tpl.name}</TableCell>
                        <TableCell>
                          <Badge variant={tpl.status === 'published' ? 'default' : 'secondary'} className="text-xs">
                            {tpl.status === 'published' ? t('발행됨') : t('임시저장')}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-gray-500">{tpl.source === 'ai_draft' ? t('AI 초안') : t('수동')}</TableCell>
                        <TableCell className="text-xs text-gray-500">{assignedOwnerCount(tpl.id)}</TableCell>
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
        </TabsContent>

        <TabsContent value="assign">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Link2Off className="w-4 h-4 text-muted-foreground" />{t('선주별 템플릿 할당')}
              </CardTitle>
              <p className="text-xs text-gray-400">{t('한 번 배정하면 다시 바꾸기 전까지 그 템플릿이 계속 쓰입니다.')}</p>
            </CardHeader>
            <CardContent className="pt-0">
              {loading ? (
                <div className="text-center py-6 text-sm text-gray-500">{t('불러오는 중...')}</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('선주')}</TableHead>
                      <TableHead>{t('현재 템플릿')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {companies.map(company => {
                      const current = assignments.find(a => a.owner_id === company.id);
                      return (
                        <TableRow key={company.id} className={company.id === highlightOwnerId ? 'bg-blue-50' : ''}>
                          <TableCell className="text-sm">{company.name}</TableCell>
                          <TableCell>
                            {permissions.canCreate ? (
                              <Select value={current?.template_id || UNASSIGNED} onValueChange={v => handleAssignmentChange(company.id, v)}>
                                <SelectTrigger className="h-8 w-64 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={UNASSIGNED}>{t('(배정 안 함)')}</SelectItem>
                                  {publishedTemplates.map(tpl => <SelectItem key={tpl.id} value={tpl.id}>{tpl.name}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            ) : (
                              <span className="text-sm text-gray-500">{templates.find(tpl => tpl.id === current?.template_id)?.name || t('(배정 안 함)')}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
