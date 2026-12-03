-- 선원 상세 화면의 "AI 선원 평가" 탭 — 실행 기록을 저장해 리스트로 관리하고, 과거 결과를
-- 다시 클릭해서 그대로 볼 수 있게 한다(중복 AI 호출로 인한 비용 발생 방지, 사용자 요청 2026-12-03).
CREATE TABLE IF NOT EXISTS crew_ai_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_member_id uuid NOT NULL REFERENCES crew_members(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  output_language text NOT NULL DEFAULT 'ko',
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crew_ai_evaluations_crew_member_id ON crew_ai_evaluations(crew_member_id, created_at DESC);
