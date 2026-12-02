// 로그인 화면의 "업데이트 소식" — GitHub 공개 레포(fish7933/ink-cms)의 최근 커밋 메시지를
// 그대로 가져와 보여준다. 예전에는 의미 있는 변경을 할 때마다 Claude가 update_announcements
// 테이블에 직접 한 줄씩 수동으로 추가했는데, 사용자가 "일일이 추가하지 말고 동적으로
// 만들어달라"고 요청해서(2026-12-02) 커밋 메시지를 그대로 쓰는 방식으로 바꿨다 — 이제
// 커밋을 push하는 순간 자동으로 반영되고, 별도로 공지를 추가하는 절차가 필요 없다.
// (커밋 메시지 자체가 공지 내용이 되므로, 커밋 메시지 첫 줄을 사용자가 읽기 좋게 쓸 것.)
const GITHUB_REPO = 'fish7933/ink-cms';

export interface UpdateAnnouncement {
  id: string;
  summary: string;
  detail: string | null;
  created_at: string;
}

interface GitHubCommit {
  sha: string;
  commit: { message: string; author: { date: string } };
}

export async function getRecentUpdateAnnouncements(limit = 5): Promise<UpdateAnnouncement[]> {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits?per_page=${limit}`);
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const commits = await res.json() as GitHubCommit[];
    return commits.map(c => {
      const [summary, ...rest] = c.commit.message.split('\n\n');
      return {
        id: c.sha,
        summary,
        detail: rest.join('\n\n') || null,
        created_at: c.commit.author.date,
      };
    });
  } catch (e) {
    console.error('Error fetching update announcements from GitHub:', e);
    return [];
  }
}
