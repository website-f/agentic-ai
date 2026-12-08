import { useState } from 'react';
import { WarningIcon } from '@phosphor-icons/react';
import type { Me } from '../../api';
import { office } from '../../api/office';
import { useLang } from '../../i18n';
import { asTop, myName } from '../../office-access';
import '../../styles/me.css';

/**
 * P181i (Fitri, 9 Dec 2026: "in Prima sometimes I see me as Fauzan"): everyone opens Prima as their own record. Only the
 * developer may choose (on the office's Prima page) to open it as its top record, the CEO's; while they do, this band
 * stays on every screen, saying whose record it is, with one click back to their own. Everything done meanwhile is
 * Prima's record of that person; the office's audit log names who really did it.
 */
export function BorrowedRecordBanner({ me }: { me: Me }) {
  const { lang } = useLang();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!asTop(me)) return null;
  const ms = lang !== 'en';
  const who = me.user.name;
  const kind = (me.office?.asTopKind || 'ceo').toUpperCase();
  const back = async () => {
    setBusy(true);
    setError('');
    try {
      const now = await office.opensAs();
      await office.setOpensAs('own', now.department ?? null);
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div className="me-borrowed" role="status" aria-live="polite" data-no-translate>
      <WarningIcon size={18} weight="fill" aria-hidden="true" />
      <span className="me-borrowed-text">
        <strong>{ms ? `Anda menggunakan rekod ${who} (${kind})` : `You are using ${who}'s record (${kind})`}</strong>
        <span>
          {ms
            ? `Apa yang anda lakukan di Prima direkodkan sebagai ${who}; log pejabat menamakan ${myName(me)}.`
            : `What you do in Prima is recorded as ${who}; the office's log names ${myName(me)}.`}
        </span>
        {error && <span className="me-borrowed-error">{error}</span>}
      </span>
      <button type="button" className="btn btn-sm" onClick={back} disabled={busy}>
        {busy ? (ms ? 'Menukar…' : 'Switching…') : ms ? 'Kembali ke rekod saya' : 'Switch back to my own'}
      </button>
    </div>
  );
}
