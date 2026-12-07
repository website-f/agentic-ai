import { useState } from 'react';
import { parseEInvoiceQr } from '@prima/core';

type Detector = { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;
const detectorCtor = (): DetectorCtor | null => (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null;

/**
 * Read the QR code on a validated e-Invoice (einvoice-qr.ts): take a photo of it, or paste the MyInvois link printed
 * under it. Only the document UUID goes into the field; the picture is read on the phone and not sent or kept.
 * The browser reads QR codes where it can (Android Chrome); elsewhere the link or the UUID is pasted.
 */
export function EInvoiceScan({ onValue }: { onValue: (uuid: string) => void }) {
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const take = (raw: string) => {
    const q = parseEInvoiceQr(raw);
    if (!q) return setMsg({ tone: 'warn', text: 'This is not a MyInvois e-Invoice QR code or link. Type the UUID instead.' });
    onValue(q.uuid);
    setMsg({
      tone: 'ok',
      text: `e-Invoice ${q.uuid}${q.test ? ' (MyInvois test site)' : ''} read. Check it is still valid on MyInvois before paying.`,
    });
  };
  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    const Ctor = detectorCtor();
    if (!Ctor)
      return setMsg({
        tone: 'warn',
        text: 'This browser cannot read QR codes. Paste the link printed under the QR code, or type the UUID.',
      });
    try {
      const codes = await new Ctor({ formats: ['qr_code'] }).detect(await createImageBitmap(file));
      const hit = codes.map((c) => c.rawValue).find((v) => parseEInvoiceQr(v));
      if (hit) take(hit);
      else
        setMsg({
          tone: 'warn',
          text: codes.length
            ? 'The QR code on this photo is not a MyInvois e-Invoice.'
            : 'No QR code found on the photo. Take it closer and straight on.',
        });
    } catch {
      setMsg({ tone: 'warn', text: 'The photo could not be read. Paste the link or type the UUID.' });
    }
  };
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }} data-testid="einvoice-scan">
      <label className="btn btn-sm">
        Scan e-Invoice QR
        <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void fromPhoto(e.target.files?.[0])} />
      </label>
      <button
        type="button"
        className="btn btn-sm"
        onClick={async () => {
          try {
            take(await navigator.clipboard.readText());
          } catch {
            setMsg({ tone: 'warn', text: 'Paste the link into the field instead; it is read when you save.' });
          }
        }}
      >
        Paste MyInvois link
      </button>
      {msg && (
        <span className="small" style={{ color: msg.tone === 'ok' ? 'var(--ok, inherit)' : 'var(--warn, inherit)' }}>
          {msg.text}
        </span>
      )}
    </div>
  );
}
