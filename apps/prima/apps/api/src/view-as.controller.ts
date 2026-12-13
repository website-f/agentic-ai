import { Controller, ForbiddenException, Get, Header, Req, UseGuards } from '@nestjs/common';
import { accessClosed, dateOf, fromMs, type User } from '@prima/core';
import { AuthGuard, verifiedEntraAssertion, type AuthedRequest } from './auth';
import { Db } from './db';
import { officeViewer, viewAsConfig, viewAsOf } from './view-as';
import { postsOf } from './posts';

export interface ViewAsPerson {
  id: string;
  name: string;
  title: string;
  role: User['role'];
  department?: User['department'];
  companyIds: string[];
  leadership?: User['leadership'];
  opsTier?: User['opsTier'];
}

/** The View as bar's own routes. Both answer for the viewer, whoever is being viewed. */
@Controller('api/view-as')
@UseGuards(AuthGuard)
export class ViewAsController {
  constructor(private readonly db: Db) {}

  private async viewer(req: AuthedRequest): Promise<string | null> {
    const mark = viewAsOf(req);
    if (mark) return mark.viewerId;
    // P187: the office's system developer, through the office (view-as.ts officeViewer).
    if (req.office && req.userId) {
      const res = await this.db.pool.query('SELECT data FROM prima.users WHERE id = $1', [req.userId]);
      const u = res.rows[0]?.data as User | undefined;
      return u && officeViewer(u) ? u.id : null;
    }
    const a = verifiedEntraAssertion(req);
    const cfg = viewAsConfig();
    return a && cfg.on && cfg.viewers.has(a.oid.toLowerCase()) ? a.userId : null;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async status(@Req() req: AuthedRequest) {
    const viewerId = await this.viewer(req);
    // posts: the accounts this Microsoft account holds when it holds more than one (post switch, posts.ts). An account
    // on the owner's shared list, not a View as viewer, gets only its posts and the one this tab works as (postId).
    if (!viewerId) {
      const posts = postsOf(req);
      return posts.length > 1
        ? { allowed: false, viewerId: null, viewingId: null, posts, postId: verifiedEntraAssertion(req)?.userId ?? null }
        : { allowed: false, viewerId: null, viewingId: null, posts: [] };
    }
    return { allowed: true, viewerId, viewingId: viewAsOf(req)?.targetId ?? null, posts: postsOf(req) };
  }

  @Get('people')
  @Header('Cache-Control', 'no-store')
  async people(@Req() req: AuthedRequest): Promise<ViewAsPerson[]> {
    if (!(await this.viewer(req))) throw new ForbiddenException('View as is not allowed for this account.');
    const res = await this.db.pool.query(`SELECT data FROM prima.users WHERE NOT (data ? 'integration') ORDER BY data->>'name', id`);
    const today = dateOf(fromMs(Date.now()));
    return res.rows
      .map((r) => r.data as User)
      .filter((u) => !accessClosed(u, today))
      .map((u) => ({
        id: u.id,
        name: u.name,
        title: u.title,
        role: u.role,
        department: u.department,
        companyIds: u.companyIds ?? [],
        leadership: u.leadership,
        opsTier: u.opsTier,
      }));
  }
}
