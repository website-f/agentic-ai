// Hand-overs between departments and real-data import (connect-departments, 2 Nov 2026).
// Every route runs as the signed-in person (Db.asUser): the database walls and the service checks decide what they see.
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  IMPORTABLE_KINDS,
  ImportError,
  OrgLinkError,
  importAiBrief,
  importSpec,
  parseImportAiAnswer,
  registeredRollouts,
  valueShape,
  type ImportKind,
  type ImportOptions,
} from '@prima/core';
import { ArishaBusy, ArishaUnavailable, IdentityToken, askArisha, askArishaOn } from './arisha';
import { arishaProvider, officeModel } from './arisha-office';
import { AuthGuard, UserId, type AuthedRequest } from './auth';
import { Db } from './db';
import { orgLinksProblems } from './org-links-readiness';
import { HealthDetailGuard } from './health-key';

/**
 * P90: the optional AI helper for columns the in-browser matcher could not place (Fitri, owner of this office
 * deployment, asked for AI here, 9 Nov 2026). Off unless PRIMA_IMPORT_AI_ENABLED=true and Arisha AI itself is on. It
 * sends only the unmatched column names and value shapes ("AA9999999", "99/99/9999"; reshaped here again, so a real
 * value can never reach the model even from a changed browser) and the record's field names; no tools, no records.
 * The person still sees and confirms every suggestion, and every row is checked by the record's own save.
 */
export const importAiOn = (env: NodeJS.ProcessEnv = process.env) => env.PRIMA_IMPORT_AI_ENABLED?.trim() === 'true' && !!arishaProvider(env);
const importAiToken = new IdentityToken();

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function kindOf(v: unknown): ImportKind {
  const k = str(v, 40) as ImportKind;
  if (!IMPORTABLE_KINDS.includes(k)) throw new HttpException({ message: 'This kind of record is not imported in bulk.' }, 400);
  return k;
}

/** P81: the person's column choices, header row and skipped rows, bounded; anything malformed is left out. */
function importOptions(b: Record<string, unknown> | undefined): ImportOptions {
  const mapping = Array.isArray(b?.mapping) && b.mapping.length <= 300 ? b.mapping.map((x) => str(x, 40)) : null;
  const headerRow =
    Number.isInteger(b?.headerRow) && (b!.headerRow as number) >= 0 && (b!.headerRow as number) < 100_000 ? (b!.headerRow as number) : null;
  const skip = Array.isArray(b?.skip)
    ? b.skip.filter((n): n is number => Number.isInteger(n) && n > 0 && n < 100_000).slice(0, 1000)
    : null;
  return { mapping, headerRow, skip };
}

/** Map the layer's own errors to HTTP; everything else goes to the shared filter. */
async function mapped<R>(p: Promise<R>): Promise<R> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof OrgLinkError || e instanceof ImportError) throw new HttpException({ message: e.message }, e.status);
    throw e;
  }
}

@Controller('api/org')
@UseGuards(AuthGuard)
export class OrgController {
  constructor(private db: Db) {}

  /** Guide cards for me: what to enter, from where, whom to ask, what is reused (read-only help). */
  @Get('guide')
  guide(@UserId() uid: string) {
    return mapped(this.db.asUser(uid, async (svc, u) => svc.guideCards(u)));
  }

  /** V13: the read-only process page: owner, approvers, papers, records kept and time targets per workflow rule. */
  @Get('processes')
  processes(@UserId() uid: string) {
    return mapped(this.db.asUser(uid, async (svc, u) => svc.processSheet(u)));
  }

  /** My hand-overs from other departments. */
  @Get('inbox')
  inbox(@UserId() uid: string, @Query('offset') offset?: string) {
    const n = offset === undefined ? 0 : Number(offset);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new HttpException({ message: 'Offset must be a whole number.' }, 400);
    return mapped(this.db.asUser(uid, (svc, u) => svc.orgLinks.inbox(u, { offset: n })));
  }

  @Post('inbox/:id/close')
  close(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const outcome = b?.outcome === 'not_needed' ? 'not_needed' : 'done';
    return mapped(this.db.asUser(uid, (svc, u) => svc.orgLinks.close(u, str(id, 200), outcome, str(b?.note, 500))));
  }

  @Post('inbox/:id/read')
  read(@UserId() uid: string, @Param('id') id: string) {
    return mapped(this.db.asUser(uid, (svc, u) => svc.orgLinks.markRead(u, str(id, 200))));
  }

  /** How departments connect; counts and the late list for ACT and group leadership. */
  @Get('map')
  map(@UserId() uid: string) {
    return mapped(this.db.asUser(uid, async (svc, u) => ({ ...(await svc.orgLinks.map(u)), rollouts: registeredRollouts() })));
  }

  @Get('import/:kind/template')
  template(@UserId() uid: string, @Param('kind') kind: string) {
    return mapped(this.db.asUser(uid, async (svc) => svc.orgImport.template(kindOf(kind))));
  }

  @Post('import/:kind/preview')
  preview(@UserId() uid: string, @Param('kind') kind: string, @Body() b: Record<string, unknown>) {
    const k = kindOf(kind);
    return mapped(
      this.db.asUser(uid, (svc, u) => svc.orgImport.preview(u, k, str(b?.companyId, 60) || null, str(b?.csv, 1_000_001), importOptions(b))),
    );
  }

  @Post('import/:kind/commit')
  commit(@UserId() uid: string, @Param('kind') kind: string, @Body() b: Record<string, unknown>) {
    const k = kindOf(kind);
    return mapped(
      this.db.asUser(uid, (svc, u) =>
        svc.orgImport.commit(u, k, str(b?.companyId, 60) || null, str(b?.csv, 1_000_001), str(b?.fingerprint, 64), {
          ...importOptions(b),
          backup: str(b?.backup, 200),
        }),
      ),
    );
  }

  /** P90: is the optional AI helper switched on here (the screen shows its button only then). */
  @Get('import-ai')
  importAiState() {
    return { on: importAiOn() };
  }

  /** P90: suggestions for the columns the matcher left, from names and value shapes only. Advice; the person decides. */
  @Post('import/:kind/ai-columns')
  async importAiColumns(@UserId() uid: string, @Param('kind') kind: string, @Body() b: Record<string, unknown>, @Req() req: AuthedRequest) {
    const k = kindOf(kind);
    const provider = arishaProvider();
    if (!provider || !importAiOn()) throw new ServiceUnavailableException('The AI helper for imports is not switched on here.');
    const raw = Array.isArray(b?.columns) ? b.columns.slice(0, 40) : [];
    const columns = raw
      .map((c) => c as Record<string, unknown>)
      .filter((c) => Number.isInteger(c?.index) && (c.index as number) >= 0 && (c.index as number) < 300)
      .map((c) => ({
        index: c.index as number,
        header: str(c.header, 60),
        // Shapes only, made again here: whatever was sent, no value reaches the model.
        sample: (Array.isArray(c.shapes) ? c.shapes.slice(0, 3) : []).map((s) => valueShape(str(s, 40))),
      }));
    if (!columns.length) return { matches: [], source: 'none' };
    // The template is the same read every importer has; the save still checks each row's permission.
    const spec = await this.db.asUser(uid, async () => importSpec(k));
    const fields = spec.fields.map((f) => ({ key: f.key, label: f.label, type: f.type }));
    const brief = importAiBrief(spec.label, columns, fields);
    try {
      const input = { history: [], brief, tools: null };
      let answer;
      if (provider.kind === 'azure') answer = await askArisha(provider.azure, () => importAiToken.get(), input);
      else {
        if (req.office?.via !== 'person') throw new ForbiddenException('Open Prima from the office to use the AI helper.');
        answer = await askArishaOn(officeModel(provider.office, uid), input);
      }
      return {
        matches: parseImportAiAnswer(
          answer.text,
          columns.map((c) => c.index),
          fields.map((f) => f.key),
        ),
        source: 'Arisha AI (column names and value shapes only; no values were sent)',
      };
    } catch (e) {
      if (e instanceof ForbiddenException) throw e;
      if (e instanceof ArishaBusy) throw new HttpException(e.message, 429);
      if (e instanceof ArishaUnavailable) throw new ServiceUnavailableException(e.message);
      console.error('Import AI request failed'); // Never log the brief or the answer.
      throw new ServiceUnavailableException(
        'The AI helper could not answer. Match the columns yourself; the rest of the import works without it.',
      );
    }
  }

  // N2 bulk data load (Fauzan, 11 Nov 2026): each load's counts, and the CEO's OK before that person's next load.
  @Get('import-loads')
  loads(@UserId() uid: string) {
    return mapped(this.db.asUser(uid, (svc, u) => svc.orgImport.loads(u)));
  }

  @Post('import-loads/:id/ok')
  okLoad(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return mapped(this.db.asUser(uid, (svc, u) => svc.orgImport.okLoad(u, str(id, 120), str(b?.comment, 500))));
  }
}

@Controller('api')
export class OrgHealthController {
  constructor(private db: Db) {}

  /**
   * Whether the hand-over layer can run: off (PRIMA_ORG_LINKS not set) is a valid state; on with tables or walls
   * missing is not ready. Names only, never data.
   */
  @Get('health/org-links')
  @UseGuards(HealthDetailGuard)
  async orgLinks() {
    const on = this.db.orgLinks;
    const problems = await orgLinksProblems(this.db.pool);
    return { on, installed: problems.length === 0, ready: !on || problems.length === 0, problems };
  }
}
