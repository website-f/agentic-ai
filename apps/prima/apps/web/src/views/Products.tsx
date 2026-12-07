import { Named } from '../named';
import { useState } from 'react';
import type { CertBody, ProofInput } from '@prima/core';
import { api, type ProductBoard, type ProductCertInput, type ProductInput, type ProposalCheck } from '../api';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, useAction, useLoad, type Tone } from '../ui';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import { ProofPicker } from './Proof';
import { PlusIcon } from '@phosphor-icons/react';
import { ImportButton } from './ImportDrawer';

/**
 * Products sold or rented to clients (Fauzan, 26 Oct 2026). The PDPA officer keeps each product's personal data
 * details and its certificates (MySTI, SIRIM, MCMC or others) with how to renew or obtain them; the Operations
 * Director checks a proposal is ready before it is sent to the client.
 */

type Product = ProductBoard['products'][number];
type Cert = Product['certs'][number];

const CERT_TONE: Record<Cert['state'], [Tone, string]> = {
  valid: ['ok', 'Valid'],
  due: ['warn', 'Renew soon'],
  urgent: ['crit', 'Expiring'],
  expired: ['crit', 'Expired'],
  applying: ['warn', 'Applying'],
  not_started: ['crit', 'Not obtained'],
};
const MODE: Record<Product['mode'], string> = { SALE: 'Sold', RENTAL: 'Rented', BOTH: 'Sold or rented' };

const worstCert = (p: Product) => {
  const order: Cert['state'][] = ['expired', 'not_started', 'urgent', 'due', 'applying', 'valid'];
  return order.find((st) => p.certs.some((c) => c.state === st));
};
const PRODUCT_COLUMNS: DtColumn<Product>[] = [
  { id: 'name', label: 'Product', value: (p) => p.name, render: (p) => <strong>{p.name}</strong>, phone: 'title' },
  { id: 'category', label: 'Category', value: (p) => p.category, phone: 'sub' },
  { id: 'mode', label: 'Sold or rented', value: (p) => MODE[p.mode], translate: true },
  {
    id: 'data',
    label: 'Personal data',
    value: (p) => (p.personalData.length ? p.personalData.join(', ') : 'no personal data'),
    sort: false,
    hideBelow: 1200,
  },
  { id: 'supplier', label: 'Supplier', value: (p) => p.supplier, hideBelow: 1100 },
  { id: 'kept', label: 'Kept (days)', value: (p) => p.retentionDays, sort: 'number', hideBelow: 1300 },
  {
    id: 'certs',
    label: 'Certificates',
    value: (p) => p.certs.length,
    sort: 'number',
    align: 'left',
    render: (p) => {
      const w = worstCert(p);
      return w ? (
        <Chip tone={CERT_TONE[w][0]}>{`${p.certs.length} · ${CERT_TONE[w][1]}`}</Chip>
      ) : (
        <span className="muted">None recorded.</span>
      );
    },
    hideBelow: 1100,
  },
  {
    id: 'ready',
    label: 'Proposals',
    value: (p) => (p.readiness.ready ? 'Ready for proposals' : 'Not ready'),
    translate: true,
    render: (p) => (p.readiness.ready ? <Chip tone="ok">Ready for proposals</Chip> : <Chip tone="crit">Not ready</Chip>),
  },
];
const PRODUCT_FILTERS: DtFilter<Product>[] = [
  {
    id: 'ready',
    label: 'Proposals',
    value: (p) => (p.readiness.ready ? 'ready' : 'not'),
    options: [
      { value: 'ready', label: 'Ready for proposals' },
      { value: 'not', label: 'Not ready' },
    ],
  },
  { id: 'category', label: 'Category', value: (p) => p.category },
  { id: 'mode', label: 'Sold or rented', value: (p) => p.mode, optionLabel: (v) => MODE[v as Product['mode']] ?? v },
];

export function ProductsPanel() {
  const { data, error } = useLoad(() => api.productBoard(), []);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="products" />;
  const open = data.products.find((p) => p.id === openId);
  // The PDPA officer keeps the list; the owner may too (P78).
  const officer = data.canKeep;
  return (
    <>
      {data.certsDue.length > 0 && (
        <div className="notice" data-tone="warn" role="status" style={{ marginBottom: 12 }}>
          Certificates to renew: {data.certsDue.map((d) => `${d.product} (${d.cert.body}, ${dateLabel(d.cert.expiresOn)})`).join('; ')}.
        </div>
      )}
      <section className="panel">
        <div className="panel-head">
          <h3>Products sold or rented to clients</h3>
          {officer && !adding && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>
                <PlusIcon size={14} weight="bold" aria-hidden="true" />
                Add product
              </button>
              <ImportButton kind="pdpaProduct" />
            </div>
          )}
        </div>
        {adding && <ProductForm onDone={() => setAdding(false)} />}
        <DataTable
          label="Products sold or rented to clients"
          stateKey="board.pdpa.products"
          rows={data.products}
          rowKey={(p) => p.id}
          columns={PRODUCT_COLUMNS}
          filters={PRODUCT_FILTERS}
          searchText={(p) => `${p.notes ?? ''} ${p.certs.map((c) => `${c.body} ${c.scheme ?? ''} ${c.ref ?? ''}`).join(' ')}`}
          onRowClick={(p) => setOpenId(p.id)}
          rowTone={(p) => (p.readiness.ready ? undefined : 'crit')}
          actions={(p) => [{ label: 'Details', onClick: () => setOpenId(p.id) }]}
          empty={
            <div className="empty">
              No products yet.
              {officer ? ' Use Add product to record what is sold or rented to clients.' : ' The PDPA officer records them.'}
            </div>
          }
        />
        {open && (
          <Drawer title={open.name} sub={`${open.category} · ${MODE[open.mode]}`} onClose={() => setOpenId(null)}>
            <ProductLine p={open} officer={officer} startOpen />
          </Drawer>
        )}
      </section>
    </>
  );
}

function ProductLine({ p, officer, startOpen }: { p: Product; officer: boolean; startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  const [editing, setEditing] = useState(false);
  const [cert, setCert] = useState<Cert | 'new' | null>(null);
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>{p.name}</div>
          <div className="muted small">
            {p.category} · {MODE[p.mode]} · {p.personalData.length ? `collects ${p.personalData.join(', ')}` : 'no personal data'}
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {p.readiness.ready ? <Chip tone="ok">Ready for proposals</Chip> : <Chip tone="crit">Not ready</Chip>}
          <button className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Details'}
          </button>
        </div>
      </div>
      {open && (
        <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div>
            Supplier {p.supplier || 'not set'} · data kept {p.retentionDays ? `${p.retentionDays} days` : 'not set'} ·{' '}
            {p.clientConsent ? 'client consent needed before use' : 'no client consent needed'}
          </div>
          {p.notes && <div>{p.notes}</div>}
          {p.readiness.blockers.length > 0 && (
            <div style={{ color: 'var(--crit)' }}>Blocks proposals: {p.readiness.blockers.join(' ')}</div>
          )}
          <div style={{ fontWeight: 600 }}>Certificates</div>
          {p.certs.length === 0 && <div className="muted">None recorded.</div>}
          {p.certs.map((c) => (
            <div key={c.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <Chip tone={CERT_TONE[c.state][0]}>{CERT_TONE[c.state][1]}</Chip>
                <span>
                  {c.body === 'OTHER' ? c.scheme : `${c.body}${c.scheme ? `, ${c.scheme}` : ''}`}
                  {c.ref ? ` · ${c.ref}` : ''}
                  {c.expiresOn ? ` · expires ${dateLabel(c.expiresOn)}` : ''}
                </span>
                {officer && (
                  <button className="btn btn-ghost btn-sm" onClick={() => setCert(c)}>
                    Update
                  </button>
                )}
              </div>
              {c.procedure && <div className="muted">How to renew or obtain: {c.procedure}</div>}
            </div>
          ))}
          {officer && (
            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setCert('new')}>
                Add certificate
              </button>
              <button data-no-confirm className="btn btn-ghost btn-sm" onClick={() => setEditing(!editing)}>
                {editing ? 'Cancel edit' : 'Edit product'}
              </button>
            </div>
          )}
          {cert && <CertForm productId={p.id} cert={cert === 'new' ? null : cert} onDone={() => setCert(null)} />}
          {editing && <ProductForm product={p} onDone={() => setEditing(false)} />}
        </div>
      )}
    </div>
  );
}

function ProductForm({ product, onDone }: { product?: Product; onDone: () => void }) {
  const [f, setF] = useState<ProductInput>({
    id: product?.id ?? null,
    name: product?.name ?? '',
    category: product?.category ?? '',
    mode: product?.mode ?? 'RENTAL',
    supplier: product?.supplier ?? '',
    personalData: product?.personalData ?? [],
    retentionDays: product?.retentionDays ?? null,
    clientConsent: product?.clientConsent ?? false,
    notes: product?.notes ?? '',
  });
  const [data, setData] = useState((product?.personalData ?? []).join(', '));
  const act = useAction();
  const set = (p: Partial<ProductInput>) => setF({ ...f, ...p });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
      <Named label="Name">
        <input
          className="input"
          aria-label="Name"
          placeholder="Product name"
          value={f.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </Named>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Named label="Category">
          <input
            className="input"
            aria-label="Category"
            placeholder="Category, e.g. CCTV"
            value={f.category}
            onChange={(e) => set({ category: e.target.value })}
          />
        </Named>
        <Named label="Sold or rented">
          <select
            className="select"
            aria-label="Sold or rented"
            value={f.mode}
            onChange={(e) => set({ mode: e.target.value as ProductInput['mode'] })}
          >
            <option value="SALE">Sold</option>
            <option value="RENTAL">Rented</option>
            <option value="BOTH">Sold or rented</option>
          </select>
        </Named>
        <Named label="Supplier">
          <input className="input" aria-label="Supplier" value={f.supplier} onChange={(e) => set({ supplier: e.target.value })} />
        </Named>
      </div>
      <Named label="Personal data collected">
        <input
          className="input"
          aria-label="Personal data collected"
          placeholder="Personal data collected, comma separated (empty if none)"
          value={data}
          onChange={(e) => setData(e.target.value)}
        />
      </Named>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Named label="Days kept">
          <input
            className="input"
            type="number"
            min={0}
            aria-label="Days kept"
            placeholder="Days the data is kept"
            value={f.retentionDays ?? ''}
            onChange={(e) => set({ retentionDays: Number(e.target.value) || null })}
          />
        </Named>
        <label className="small">
          <input type="checkbox" checked={f.clientConsent} onChange={(e) => set({ clientConsent: e.target.checked })} /> Client must agree
          before use
        </label>
      </div>
      <Named label="Notes">
        <textarea className="textarea" aria-label="Notes" value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Named>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || f.name.trim().length < 2}
          onClick={() =>
            act
              .run(
                () =>
                  api.saveProduct({
                    ...f,
                    personalData: data
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  }),
                'Saved.',
              )
              .then((r) => r && onDone())
          }
        >
          Save
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function CertForm({ productId, cert, onDone }: { productId: string; cert: Cert | null; onDone: () => void }) {
  const [f, setF] = useState<ProductCertInput>({
    certId: cert?.id ?? null,
    body: cert?.body ?? 'MCMC',
    scheme: cert?.scheme ?? '',
    ref: cert?.ref ?? '',
    status: cert?.status ?? 'not_started',
    expiresOn: cert?.expiresOn ?? null,
    procedure: cert?.procedure ?? '',
  });
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const set = (p: Partial<ProductCertInput>) => setF({ ...f, ...p });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Named label="Body">
          <select className="select" aria-label="Body" value={f.body} onChange={(e) => set({ body: e.target.value as CertBody })}>
            <option value="MySTI">MySTI</option>
            <option value="SIRIM">SIRIM</option>
            <option value="MCMC">MCMC</option>
            <option value="OTHER">Other body</option>
          </select>
        </Named>
        <Named label="Scheme">
          <input
            className="input"
            aria-label="Scheme"
            placeholder={f.body === 'OTHER' ? 'Body and scheme' : 'Scheme (optional)'}
            value={f.scheme}
            onChange={(e) => set({ scheme: e.target.value })}
          />
        </Named>
        <Named label="Reference">
          <input
            className="input"
            aria-label="Reference"
            placeholder="Certificate no."
            value={f.ref}
            onChange={(e) => set({ ref: e.target.value })}
          />
        </Named>
        <Named label="Status">
          <select
            className="select"
            aria-label="Status"
            value={f.status}
            onChange={(e) => set({ status: e.target.value as ProductCertInput['status'] })}
          >
            <option value="valid">Valid</option>
            <option value="applying">Applying</option>
            <option value="not_started">Not obtained</option>
          </select>
        </Named>
        <label className="small">
          Expires{' '}
          <input className="input" type="date" value={f.expiresOn ?? ''} onChange={(e) => set({ expiresOn: e.target.value || null })} />
        </label>
      </div>
      <Named label="Procedure">
        <textarea
          className="textarea"
          aria-label="Procedure"
          placeholder="How to renew or obtain it: steps, documents, who to contact"
          value={f.procedure}
          onChange={(e) => set({ procedure: e.target.value })}
        />
      </Named>
      <ProofPicker site={null} refText="Certificate" items={proof} onChange={setProof} documentsOnly required={f.status === 'valid'} />
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={() => act.run(() => api.saveProductCert(productId, f, proof), 'Certificate saved.').then((r) => r && onDone())}
        >
          Save certificate
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The Operations Director ticks the products in a proposal and sees whether it can go to the client. */
export function ProposalPanel() {
  const { data, error } = useLoad(() => api.productBoard(), []);
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<ProposalCheck | null>(null);
  const act = useAction();
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="products" />;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Proposal check</h3>
          <div className="muted small">
            Tick the products in the proposal. It is ready when every product has its personal data details and valid certificates.
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 }}>
        {data.products.map((p) => (
          <label key={p.id} className="small">
            <input
              type="checkbox"
              checked={picked.includes(p.id)}
              onChange={(e) => {
                setResult(null);
                setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id));
              }}
            />{' '}
            {p.name}
          </label>
        ))}
        <div>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !picked.length}
            onClick={() => act.run(() => api.proposalReadiness(picked)).then((r) => r && setResult(r))}
          >
            Check proposal
          </button>
        </div>
        <ErrorNotice error={act.error} />
      </div>
      {result && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="notice" data-tone={result.ready ? 'ok' : 'crit'} role="status">
            {result.ready ? 'Ready to send, with the client actions below.' : 'Not ready: fix the items below before sending.'}
          </div>
          {result.products.map((p) => (
            <div key={p.id} className="small">
              <div style={{ fontWeight: 600 }}>
                {p.name}: {p.ready ? 'ready' : 'not ready'}
              </div>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {p.blockers.map((b, i) => (
                  <li key={`b${i}`} style={{ color: 'var(--crit)' }}>
                    {b}
                  </li>
                ))}
                {p.actions.map((a, i) => (
                  <li key={`a${i}`}>{a}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
