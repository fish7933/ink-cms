import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { TabProvider } from '@/contexts/TabContext';
import { UISettingsProvider } from '@/contexts/UISettingsContext';
import LoginPage from '@/pages/LoginPage';
import AuthCallback from '@/pages/AuthCallback';
import SalaryTemplatePrintPage from '@/pages/SalaryTemplatePrintPage';
import ApprovalDocumentPrintPage from '@/pages/ApprovalDocumentPrintPage';
import CrewResumePage from '@/pages/CrewResumePage';
import RotationPlanPrintPage from '@/pages/RotationPlanPrintPage';
import RotationPlanLedgerPrintPage from '@/pages/RotationPlanLedgerPrintPage';
import ShipCrewListPrintPage from '@/pages/ShipCrewListPrintPage';
import EmployeePayslipPrintPage from '@/pages/EmployeePayslipPrintPage';
import EmployeePayrollLedgerPrintPage from '@/pages/EmployeePayrollLedgerPrintPage';
import CrewPayslipPrintPage from '@/pages/CrewPayslipPrintPage';
import CrewPayrollLedgerPrintPage from '@/pages/CrewPayrollLedgerPrintPage';
import CrewSickPayStatementPrintPage from '@/pages/CrewSickPayStatementPrintPage';
import CrewDeferredPayStatementPrintPage from '@/pages/CrewDeferredPayStatementPrintPage';
import CrewAllowanceStatementPrintPage from '@/pages/CrewAllowanceStatementPrintPage';
import CrewAiEvaluationPrintPage from '@/pages/CrewAiEvaluationPrintPage';
import Layout from '@/components/Layout';
import MobileShell from '@/components/mobile/MobileShell';
import { Toaster } from '@/components/ui/toaster';
import { useViewMode } from '@/hooks/use-view-mode';

function App() {
  const { effectiveMode } = useViewMode();
  return (
    <Router>
      <UISettingsProvider>
      <TabProvider>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          {/* 사이드바/헤더/탭바를 완전히 우회하는 순수 인쇄 문서 라우트 (Layout 밖) */}
          <Route path="/print/salary-templates/:id" element={<SalaryTemplatePrintPage />} />
          <Route path="/print/documents/:id" element={<ApprovalDocumentPrintPage />} />
          <Route path="/print/crew/:id/resume" element={<CrewResumePage />} />
          <Route path="/print/rotation-plans/:id" element={<RotationPlanPrintPage />} />
          <Route path="/print/rotation-plans-ledger" element={<RotationPlanLedgerPrintPage />} />
          <Route path="/print/ships/:shipId/crew-list" element={<ShipCrewListPrintPage />} />
          <Route path="/print/employee-payslips/:id" element={<EmployeePayslipPrintPage />} />
          <Route path="/print/employee-payroll-ledger/:periodId" element={<EmployeePayrollLedgerPrintPage />} />
          <Route path="/print/crew-payslips/:id" element={<CrewPayslipPrintPage />} />
          <Route path="/print/crew-payroll/:periodId" element={<CrewPayrollLedgerPrintPage />} />
          <Route path="/print/sick-pay-statement/:recordId/:yearMonth" element={<CrewSickPayStatementPrintPage />} />
          <Route path="/print/deferred-pay-statement/:payslipId" element={<CrewDeferredPayStatementPrintPage />} />
          <Route path="/print/allowance-statement/:payslipId" element={<CrewAllowanceStatementPrintPage />} />
          <Route path="/print/crew-ai-evaluations/:id" element={<CrewAiEvaluationPrintPage />} />
          {/* 모바일 전용 화면 세트 — PC/모바일 전환(viewMode, Header.tsx)이나 좁은 뷰포트일 때
              데스크탑 Layout(탭 기반) 대신 이쪽으로. 북마크 가능한 하위 경로는 아직 없음(v1). */}
          <Route path="*" element={effectiveMode === 'mobile' ? <MobileShell /> : <Layout />} />
        </Routes>
        <Toaster />
      </TabProvider>
      </UISettingsProvider>
    </Router>
  );
}

export default App;
