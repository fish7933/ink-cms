-- 선주가 선원에게 부여하는 사번(있는 경우만) — 관리비 청구서 "급여&수당" 탭의 "사번" 열에
-- 자동으로 들어간다(사용자 요청 2026-12-04).
ALTER TABLE crew_members ADD COLUMN IF NOT EXISTS owner_employee_number TEXT;
