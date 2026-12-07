// Plain refusal wording (retest of 6 Dec 2026, step 2). The server's refusal reads "Not allowed: <action> for company
// <id or reason>. Ask the company or check your authority grant." That names an internal action code and a company id,
// and is blank when no company was picked. Staff see one plain sentence instead; the screen translator turns it into
// Malay. The server message itself is unchanged (tests and logs read it).
const SERVER = /^Not allowed: (\S+) for company (.*?)\. Ask the company or check your authority grant\.$/;

/** True when the message is the server's access refusal. */
export const isRefusal = (msg: string) => SERVER.test(msg);

export function plainRefusal(msg: string): string {
  const m = msg.match(SERVER);
  if (!m) return msg;
  const what = m[2].trim();
  if (!what) return 'Pick a company first: this screen shows one company at a time.';
  // A reason the server gave in brackets, e.g. "(only the CEO approves it)".
  const reason = what.match(/^\((.+)\)$/)?.[1];
  if (reason) return `This is not open to you (${reason}). If your work needs it, ask your manager.`;
  return 'This is not open to you for this company. If your work needs it, ask your manager.';
}
