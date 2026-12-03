import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/components/DraftPlanConflictDialog/en.json';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FileEdit, FilePlus } from 'lucide-react';
import type { DraftRotationPlanSummary } from '@/services/rotation.service';

i18n.addResourceBundle('en', 'DraftPlanConflictDialog', en, true, true);

const STATUS_LABEL: Record<string, string> = { draft: '임시저장', pending_approval: '결재대기' };

interface DraftPlanConflictDialogProps {
  open: boolean;
  shipName: string;
  plans: DraftRotationPlanSummary[];
  onChoosePlan: (planId: string) => void;
  onCreateNew: () => void;
}

// 같은 선박으로 이미 임시저장/결재중인 교대 계획이 있을 때, 그 계획에 포함할지 새로 작성할지
// 선택하게 한다(사용자 요청 2026-12-03) — 선원 리스트/AI 추천 배치 선박에서 교대 계획을
// 작성할 때 모두 같은 절차를 거치도록 RotationPlanFormPage 한 곳에서만 띄운다.
export default function DraftPlanConflictDialog({ open, shipName, plans, onChoosePlan, onCreateNew }: DraftPlanConflictDialogProps) {
  const { t } = useTranslation('DraftPlanConflictDialog');

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onCreateNew(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('이미 임시저장된 교대 계획이 있습니다')}</DialogTitle>
          <DialogDescription>
            {t('{{shipName}}로 아직 결재가 완료되지 않은 교대 계획이 있습니다. 이 계획에 포함하시겠습니까, 아니면 새 계획을 작성하시겠습니까?', { shipName })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 py-1">
          {plans.map(p => (
            <div key={p.id} className="flex items-center justify-between gap-3 p-2.5 rounded-md border bg-gray-50/50">
              <div className="text-sm min-w-0">
                <div className="font-medium text-gray-900 truncate">{p.plan_name}</div>
                <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-1.5">
                  <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{t(STATUS_LABEL[p.status] || p.status)}</Badge>
                  {p.rotation_date && <span>{p.rotation_date}</span>}
                </div>
              </div>
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs gap-1.5 shrink-0" onClick={() => onChoosePlan(p.id)}>
                <FileEdit className="h-3 w-3" />{t('이 계획에 포함')}
              </Button>
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={onCreateNew}>
            <FilePlus className="h-3.5 w-3.5" />{t('새로 작성')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
