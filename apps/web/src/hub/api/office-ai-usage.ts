/**
 * P205b (Fitri, 17 Dec 2026: "in sign in and usage when I click each user I don't see any AI usage reports, what they
 * used it for, and the chats and tasks"): one person's AI use, from the office's AI usage per user
 * (GET /api/ai/people-usage/{user_id}..., read only; owners, admins, IT support and the developer; opening a person's
 * report or one chat is audited by the office).
 */
import { officeFetch } from './office';

export type AiPeriod = 'today' | '7d' | '30d' | 'month' | 'last_month' | 'custom';

export interface AiSums {
  calls: number;
  errors: number;
  prompt: number;
  completion: number;
  cached: number;
  tokens: number;
  cost_usd: number;
  unpriced: number;
  copilot_calls: number;
  saved_tokens: number;
}

export interface AiReport {
  period: { start: string; end: string; timezone?: string };
  currency: string;
  totals: AiSums;
  tasks: number;
  first_used: string | null;
  last_used: string | null;
  by_feature: (AiSums & { feature: string })[];
  by_purpose: (AiSums & { purpose: string; feature: string; charged: boolean })[];
  by_agent: (AiSums & { agent_id: string | null; name: string | null })[];
  by_model: (AiSums & { provider: string; model: string; group: string | null })[];
  daily: { day: string; calls: number; tokens: number; cost_usd: number }[];
}

export interface AiConversation {
  id: string;
  title: string;
  agent_id: string;
  agent_name: string | null;
  messages: number;
  asked: number;
  first_at: string;
  last_at: string;
  first_message: string | null;
  tokens: number;
  cost_usd: number;
}

export interface AiConversationDetail {
  id: string;
  title: string;
  agent_name: string | null;
  lines: { id: number; role: string; content: string; at: string }[];
  more: boolean;
}

export interface AiTask {
  task_id: string;
  title: string;
  status: string | null;
  brief: string | null;
  agent_name: string | null;
  created_at: string | null;
  calls: number;
  tokens: number;
  cost_usd: number;
  last_at: string;
}

export interface AiWhen {
  period: AiPeriod;
  from?: string;
  to?: string;
}

function query(w: AiWhen, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ period: w.period, ...extra });
  if (w.period === 'custom') {
    if (w.from) p.set('start', w.from);
    if (w.to) p.set('end', w.to);
  }
  return p.toString();
}

const base = (userId: string) => `/api/ai/people-usage/${encodeURIComponent(userId)}`;

export const aiUsage = {
  report: (userId: string, w: AiWhen) => officeFetch<AiReport>('GET', `${base(userId)}?${query(w)}`),
  conversations: (userId: string, w: AiWhen, q = '') =>
    officeFetch<AiConversation[]>(
      'GET',
      `${base(userId)}/conversations?${query(w, { page: '1', size: '20', sort: '-last', ...(q ? { q } : {}) })}`,
    ),
  conversation: (userId: string, sessionId: string, w: AiWhen) =>
    officeFetch<AiConversationDetail>('GET', `${base(userId)}/conversations/${encodeURIComponent(sessionId)}?${query(w)}`),
  tasks: (userId: string, w: AiWhen) =>
    officeFetch<AiTask[]>('GET', `${base(userId)}/tasks?${query(w, { page: '1', size: '20', sort: '-last' })}`),
};
