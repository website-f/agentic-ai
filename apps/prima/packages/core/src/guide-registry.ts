import { ACT_GUIDE_CARDS } from './act-guide-cards';
import { CENTRAL_ADMIN_GUIDE_SPECS } from './central-admin-guide';
import { FINANCE_GUIDE_CARD_SPECS } from './finance-guide-cards';
import { registerGuideCards, type GuideCardSpec } from './guide-cards';
import { HR_GUIDE_CARDS } from './hr-guide-cards';
import { IT_MICROSOFT_GUIDE_CARDS } from './it-microsoft-guide';
import { OFFICE_GUIDE } from './office-guide';
import { OPS_GUIDE_CARDS } from './ops-guide-cards';
import { SCREEN_GUIDE_CARDS } from './screen-guide';
import { SPECIAL_OPS_GUIDE_CARDS } from './special-ops-guide';
import { TEAM_TRAINING_GUIDE_CARDS } from './team-training-guide';
import { WORK_REBALANCE_GUIDE_CARDS } from './work-rebalance-guide';

/**
 * One guide for the whole system (Fauzan, 28 Nov 2026: "Make sure the ai guide also knows about all of this. And all of
 * the system"). Every department's task cards were written in the shared card shape but only the record forms, the
 * hand-overs and Microsoft 365 were registered, so the guide panel, Arisha and the Prima helper (guideCardsFor) could not
 * see HR, Finance, Central Admin, Special Ops, ACT, Operations, the company office, work rebalancing, Train my team or
 * Staff posts. They are registered here, with one screen card for every menu screen. Each card keeps its own `allowed`
 * rule, so nobody is shown another role's task.
 */
export const DEPARTMENT_GUIDE_SETS: Record<string, readonly GuideCardSpec[]> = {
  hr: HR_GUIDE_CARDS as unknown as GuideCardSpec[],
  finance: FINANCE_GUIDE_CARD_SPECS as unknown as GuideCardSpec[],
  centralAdmin: CENTRAL_ADMIN_GUIDE_SPECS as unknown as GuideCardSpec[],
  specialOps: SPECIAL_OPS_GUIDE_CARDS as unknown as GuideCardSpec[],
  act: ACT_GUIDE_CARDS,
  operations: OPS_GUIDE_CARDS as unknown as GuideCardSpec[],
  office: OFFICE_GUIDE as unknown as GuideCardSpec[],
  workRebalance: WORK_REBALANCE_GUIDE_CARDS as unknown as GuideCardSpec[],
  teamTraining: TEAM_TRAINING_GUIDE_CARDS,
  itMicrosoft: IT_MICROSOFT_GUIDE_CARDS,
  screens: SCREEN_GUIDE_CARDS,
};

for (const set of Object.values(DEPARTMENT_GUIDE_SETS)) registerGuideCards([...set]);
