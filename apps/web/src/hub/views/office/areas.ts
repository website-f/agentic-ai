/** P204: the office's permission areas in plain words (from Roles and access, P139), for the member page's view. */

export interface Area {
  key: string;
  section: string;
  label: string;
  hint: string;
  perms: string[];
}

const WORK = 'Office and daily work';
const AI = 'AI team and knowledge';
const PEOPLE = 'People and organisation';
const SYSTEM = 'System and connections';
// P154: Forms are a Prima screen now (Library and forms); their two permissions still come with the office role.
const DOCS = 'Library and forms (in Prima)';
export const SECTIONS = [WORK, DOCS, AI, PEOPLE, SYSTEM];

export const AREAS: Area[] = [
  {
    key: 'office',
    section: WORK,
    label: 'The whole office',
    hint: 'Command center, every agent, schedules, reports and the company overview.',
    perms: ['office.view'],
  },
  { key: 'work', section: WORK, label: 'Give work to the AI', hint: 'Tasks, chat and workflows.', perms: ['work.write'] },
  { key: 'approvals', section: WORK, label: 'Approvals', hint: 'Decide what agents ask before they act.', perms: ['approvals.decide'] },
  // P150: Forms, its own two permissions (seeing and handing in; adding and reviewing forms).
  {
    key: 'forms-see',
    section: DOCS,
    label: 'Forms: see and hand in',
    hint: 'Open Forms, download the forms meant for them and hand them in.',
    perms: ['forms.view'],
  },
  {
    key: 'forms-manage',
    section: DOCS,
    label: 'Forms: create and review forms',
    hint: 'Add and change their company’s forms, see who handed in, and accept or return them.',
    perms: ['forms.manage'],
  },
  {
    key: 'assistants',
    section: WORK,
    label: 'Private assistants',
    hint: 'Their own assistants for company pulse, mail and chasing people.',
    perms: ['assistants.use'],
  },
  { key: 'twin', section: WORK, label: 'Own AI twin', hint: 'One personal AI that works for them.', perms: ['agents.own'] },
  { key: 'twin-logins', section: WORK, label: 'Own saved logins', hint: 'Website logins of their own that their AI twin may use.', perms: ['vault.own'] },
  { key: 'agents', section: AI, label: 'AI team and agents', hint: 'Create and change agents, their skills and SOPs.', perms: ['agents.manage'] },
  { key: 'brain', section: AI, label: 'Brain and learning', hint: 'What the office knows and how agents learn.', perms: ['brain.manage'] },
  {
    key: 'library',
    section: AI,
    label: 'Library files and saved logins',
    hint: 'Manage company files and the website logins agents use.',
    perms: ['vault.manage'],
  },
  {
    key: 'members',
    section: PEOPLE,
    label: 'Members and roles',
    hint: 'Add people, change their role, name or email, reset passwords. Never more access than their own.',
    perms: ['members.manage'],
  },
  {
    key: 'team',
    section: PEOPLE,
    label: 'Their own team',
    hint: 'Add and change the people below them in their company or department.',
    perms: ['team.manage'],
  },
  {
    key: 'org-see',
    section: PEOPLE,
    label: 'Organisation: see',
    hint: 'See every company and department and the setup pages, without changing them.',
    perms: ['org.read'],
  },
  {
    key: 'org-change',
    section: PEOPLE,
    label: 'Organisation: change',
    hint: 'Companies, departments, web connections and approved services.',
    perms: ['org.manage'],
  },
  { key: 'audit', section: PEOPLE, label: 'Audit log', hint: 'Every change made by people and agents.', perms: ['audit.read'] },
  { key: 'engine-see', section: SYSTEM, label: 'AI engine: see', hint: 'The AI providers, models and what the AI costs.', perms: ['engine.view'] },
  {
    key: 'engine-change',
    section: SYSTEM,
    label: 'AI engine: change',
    hint: 'Add or remove AI keys, choose models, privacy masking.',
    perms: ['engine.manage'],
  },
  {
    key: 'storage',
    section: SYSTEM,
    label: 'File storage',
    hint: 'Where company files are kept, with bucket keys and file server passwords.',
    perms: ['storage.manage'],
  },
  { key: 'mcp', section: SYSTEM, label: 'MCP tools', hint: 'Connect tools from other systems for the agents.', perms: ['mcp.manage'] },
  {
    key: 'channels',
    section: SYSTEM,
    label: 'Channels',
    hint: 'Telegram, WhatsApp, Microsoft 365 and API tokens for the company.',
    perms: ['channels.manage'],
  },
];

export const areaOf = (perm: string) => AREAS.find((a) => a.perms.includes(perm));
