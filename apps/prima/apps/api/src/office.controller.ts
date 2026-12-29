/**
 * Agentic Office glue (office P67/P132/P181c, kept for P200 when apps/prima became upstream b6f1ae07): the office reads
 * who each staff record is (to link its signed-in people to prima.users) and the company list, with a signed SYSTEM
 * call (office.ts). Read only; no Prima workflow changes. Moved out of upstream controllers.ts so that file stays
 * byte-for-byte upstream.
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { CENTRAL_EMPLOYER_IDS, RULES, accessClosed, centralEmployerName, customPostOf, dateOf, fromMs, postOf, staffClockUser, type CustomPost, type User } from '@prima/core';
import { pilotAdmits } from './auth';
import { Db } from './db';
import { OfficeSystemGuard } from './office';

@Controller('api/office')
@UseGuards(OfficeSystemGuard)
export class OfficeController {
  constructor(private db: Db) {}

  /**
   * P181c (office, Fitri 9 Dec 2026: "move to Fauzan's custom posts"): the added posts (module custom-posts-v1,
   * prima.post_customs), read as prima_app (its read policy: every signed-in person may read them; the API's own role
   * has no grant on the table). Null when the module is not installed; never a failed call.
   */
  private async postCustoms(): Promise<CustomPost[] | null> {
    const client = await this.db.pool.connect();
    try {
      const there = await client.query(`SELECT to_regclass('prima.post_customs') IS NOT NULL AS ok`);
      if (!there.rows[0]?.ok) return null;
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      const got = await client.query(`SELECT data FROM prima.post_customs ORDER BY data->>'label', id`);
      await client.query('COMMIT');
      return got.rows.map((r) => r.data as CustomPost);
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return null;
    } finally {
      client.release();
    }
  }

  /** P181c (office): every added post with who is in it, so the office's roles follow Fauzan's added posts. */
  @Get('post-customs')
  async postCustomsList() {
    const all = await this.postCustoms();
    return {
      installed: all !== null,
      customs: (all ?? []).map((c) => ({
        id: c.id,
        label: c.label,
        unit: c.unit,
        companyId: c.companyId ?? null,
        basedOn: c.basedOn,
        reportsTo: c.reportsTo,
        holderIds: Array.isArray(c.holderIds) ? c.holderIds : [],
        endedAt: c.endedAt ?? null,
      })),
    };
  }

  @Get('staff')
  async staff() {
    const res = await this.db.pool.query(`SELECT data FROM prima.users WHERE NOT (data ? 'integration') ORDER BY data->>'name', id`);
    const customs = ((await this.postCustoms()) ?? []).filter((c) => !c.endedAt);
    // P132 (office): the email on each account's staff record, so a person added in Prima can sign in to the office
    // with it. Staff records sit behind the company wall: read as prima_app with the wall opened for the companies the
    // accounts name (as companies() below), and only the email of the records the accounts point at.
    const emails = new Map<string, string>();
    const personIds = res.rows.map((r) => (r.data as User).personId).filter((x): x is string => typeof x === 'string' && !!x);
    if (personIds.length) {
      const client = await this.db.pool.connect();
      try {
        await client.query('BEGIN');
        const named = await client.query(
          `SELECT DISTINCT jsonb_array_elements_text(data->'companyIds') AS id FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
        );
        await client.query('SET LOCAL ROLE prima_app');
        await client.query(`SELECT set_config('app.company_ids', $1, true)`, [named.rows.map((r) => String(r.id)).join(',')]);
        await client.query(`SELECT set_config('app.user_id', '', true)`);
        await client.query(`SELECT set_config('app.group_user', 'off', true)`);
        await client.query(`SELECT set_config('app.walls', '', true)`);
        const got = await client.query(`SELECT id, data->>'email' AS email FROM prima.people WHERE id = ANY($1::text[])`, [personIds]);
        await client.query('COMMIT');
        for (const r of got.rows) if (typeof r.email === 'string') emails.set(String(r.id), r.email);
      } catch {
        // No emails this time (the office then adds nobody new); never a failed staff list.
        await client.query('ROLLBACK').catch(() => undefined);
      } finally {
        client.release();
      }
    }
    const today = dateOf(fromMs(Date.now()));
    return res.rows.map((r) => {
      const u = r.data as User;
      const raw = u.personId ? emails.get(u.personId) : undefined;
      const email = typeof raw === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw.trim()) ? raw.trim().toLowerCase() : null;
      return {
        // P132 (Fitri, 26 Nov 2026: "let Prima handle the organization and members"): what the office mirrors of each
        // account: its companies, central department, Prima's leadership and operations tier (the office's access level
        // is worked out from these), and whether access was closed.
        email,
        companyIds: Array.isArray(u.companyIds) ? u.companyIds : [],
        department: u.department ?? null,
        leadership: u.leadership ?? null,
        opsTier: u.opsTier ?? null,
        closed: accessClosed(u, today),
        id: u.id,
        name: u.name,
        title: u.title,
        role: u.role,
        entraOid: u.entraOid ? u.entraOid.toLowerCase() : null,
        // P74: the office opens Prima for its owner as Prima's top record (CEO, else COO).
        top: u.opsTier === 'ceo' ? 'ceo' : u.opsTier === 'coo' ? 'coo' : null,
        canSignIn: !accessClosed(u, today) && (!RULES.pilot.value.on || process.env.PRIMA_SIGNIN_EVERYONE === 'true' || pilotAdmits(u)),
        // P112: the staff record this account belongs to, so the office can say which member a Prima person is.
        personId: u.personId ?? null,
        // P179p (office): the post this account holds (staff-posts.ts), so the office role follows Prima's post.
        post: postOf(u),
        // P181c (office): the added post (custom-posts-v1) this account is in today, so its office role follows it.
        customPost: customPostOf(u, customs)?.id ?? null,
      };
    });
  }

  /**
   * P219 (office, Fitri 29 Dec 2026: "in Members show the status, so I can export it myself"): for HR's question "can every
   * staff member clock in?": each account that is not closed, whether it clocks at all (core staffClockUser: not guards,
   * site devices, the CEO, the Chairman and the Vice Chairman), its first and last clock-in and on how many days; and the
   * active office staff records no account points at. Times and names only: no place, no photo.
   */
  @Get('clock-status')
  async clockStatus() {
    const today = dateOf(fromMs(Date.now()));
    const res = await this.db.pool.query(`SELECT data FROM prima.users WHERE NOT (data ? 'integration')`);
    const users = res.rows.map((r) => r.data as User);
    const client = await this.db.pool.connect();
    try {
      await client.query('BEGIN');
      const named = await client.query(
        `SELECT company_id AS id FROM prima.grants
         UNION SELECT jsonb_array_elements_text(data->'companyIds') FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
      );
      const ids = [...new Set([...named.rows.map((r) => String(r.id)), ...CENTRAL_EMPLOYER_IDS])];
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.company_ids', $1, true)`, [ids.join(',')]);
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      await client.query(`SELECT set_config('app.group_user', 'on', true)`); // the central staff's clocks have no company
      await client.query(`SELECT set_config('app.walls', '', true)`);
      const clocks = await client.query(
        `SELECT data->>'userId' AS id, min(data->'in'->>'receivedAt') AS first, max(data->'in'->>'receivedAt') AS last,
                count(DISTINCT left(data->'in'->>'receivedAt', 10))::int AS days
           FROM prima.staff_clocks GROUP BY 1`,
      );
      const people = await client.query(
        `SELECT p.id, p.data->>'name' AS name, p.data->>'jobTitle' AS title, p.company_id AS company, c.data->>'name' AS company_name
           FROM prima.people p LEFT JOIN prima.companies c ON c.id = p.company_id
          WHERE p.data->>'role' = 'office' AND coalesce(p.data->>'status', 'active') = 'active'`,
      );
      await client.query('COMMIT');
      const ever = new Map(clocks.rows.map((r) => [String(r.id), r]));
      const held = new Set(users.map((u) => u.personId).filter(Boolean));
      return {
        today,
        accounts: users.map((u) => ({
          id: u.id,
          clocks: staffClockUser(u),
          closed: accessClosed(u, today),
          first: ever.get(u.id)?.first ?? null,
          last: ever.get(u.id)?.last ?? null,
          days: ever.get(u.id)?.days ?? 0,
        })),
        noAccount: people.rows
          .filter((r) => !held.has(String(r.id)))
          .map((r) => ({
            id: String(r.id),
            name: String(r.name ?? ''),
            title: typeof r.title === 'string' ? r.title : null,
            company: r.company_name ?? centralEmployerName(String(r.company)) ?? String(r.company),
          })),
      };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * P75: the group's companies (id and name only), so the office's owner can say which Prima company each office branch
   * is; office accounts (office-accounts.ts) are made in that company. Companies sit behind the company wall, so the
   * read runs as prima_app with the wall opened for the companies the group knows: every company a grant or a staff
   * record names (each company has its grants from the first setup on).
   */
  /**
   * P134 (office, Fitri 26 Nov 2026: "most people do not receive the sign-in email": they were never added): HR's office
   * staff records with an email, so a person HR adds in People can sign in to the office without a second step. Read as
   * prima_app through the company wall (as companies() below); only what the office needs to make the member.
   */
  @Get('people')
  async people() {
    const client = await this.db.pool.connect();
    try {
      await client.query('BEGIN');
      // P149e (office, 29 Nov 2026): the API's own role may not read prima.companies (only prima_app may, through the
      // company wall), so naming every company here made this call fail with "permission denied" every time. The
      // companies are the ones grants and accounts name (as companies() above) plus the central employers.
      const named = await client.query(
        `SELECT company_id AS id FROM prima.grants
         UNION SELECT jsonb_array_elements_text(data->'companyIds') FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
      );
      const ids = [...new Set([...named.rows.map((r) => String(r.id)), ...CENTRAL_EMPLOYER_IDS])];
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.company_ids', $1, true)`, [ids.join(',')]);
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      const res = await client.query(
        `SELECT id, company_id, data->>'name' AS name, data->>'email' AS email, data->>'jobTitle' AS title, data->>'department' AS department
           FROM prima.people
          WHERE data->>'role' = 'office' AND coalesce(data->>'status', 'active') = 'active' AND coalesce(data->>'email', '') <> ''`,
      );
      await client.query('COMMIT');
      const ok = (e: unknown) => typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim());
      return res.rows
        .filter((r) => ok(r.email))
        .map((r) => ({
          id: String(r.id),
          companyId: String(r.company_id),
          name: String(r.name ?? ''),
          email: String(r.email).trim().toLowerCase(),
          title: typeof r.title === 'string' ? r.title : null,
          department: typeof r.department === 'string' ? r.department : null,
        }));
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  @Get('companies')
  async companies() {
    const client = await this.db.pool.connect();
    try {
      await client.query('BEGIN');
      const named = await client.query(
        `SELECT company_id AS id FROM prima.grants
         UNION SELECT jsonb_array_elements_text(data->'companyIds') FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
      );
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.company_ids', $1, true)`, [named.rows.map((r) => String(r.id)).join(',')]);
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      const res = await client.query(
        `SELECT id, data->>'name' AS name, data->'aliases' AS aliases FROM prima.companies ORDER BY data->>'name', id`,
      );
      await client.query('COMMIT');
      // P81: the central employers too (no company record, but they employ the office's HQ units), and each company's
      // other names from the staff list, so the office's branch-to-company suggestion finds "UNIT HR" or "OPERASI JOHOR".
      const aliases = (v: unknown) => (Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string').slice(0, 20) : []);
      return [
        ...CENTRAL_EMPLOYER_IDS.map((id) => ({ id, name: centralEmployerName(id) ?? id, aliases: [] as string[] })),
        ...res.rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id), aliases: aliases(r.aliases) })),
      ];
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}
