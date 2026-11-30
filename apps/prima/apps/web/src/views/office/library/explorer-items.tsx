/**
 * P154: one file or folder in the explorer, as a tile (grid, pictures show themselves), a row (list) or a row of
 * columns (details), plus the rename box and the details view's sortable headings (the office's explorer/items.tsx).
 * Selection, dragging and menus are handled by the file area (explorer-area.tsx); this only draws.
 */
import { useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { ArrowDownIcon, ArrowUpIcon, FolderSimpleIcon, RobotIcon, ShieldWarningIcon } from '@phosphor-icons/react';
import { FILE_TYPE_LABEL, fileDownloadUrl, fileOrigin, fileSize, fileType, kindLabel, type LibFile } from '../../../api/office-library';
import { FileGlyph, FolderGlyph, ago } from './browse-common';
import { labelTone, splitExt, type Item, type Layout, type SortDir, type SortField } from './explorer-logic';

/** Rename in place: Enter keeps it, Escape or an unchanged name leaves it. The extension stays out of the selection. */
export function RenameBox({ value, onDone, label, fresh }: { value: string; onDone: (name: string | null) => void; label: string; fresh?: boolean }) {
  const [text, setText] = useState(value);
  const settled = useRef(false);
  const done = (keep: boolean) => {
    if (settled.current) return;
    settled.current = true;
    const t = text.trim();
    onDone(keep && t && (fresh || t !== value) ? t : null);
  };
  return (
    <input
      className="libx-rename"
      value={text}
      autoFocus
      aria-label={label}
      maxLength={200}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.currentTarget.setSelectionRange(0, splitExt(value)[0].length)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          done(true);
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          done(false);
        }
      }}
      onBlur={() => done(true)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}

/** A picture shows itself in the grid; anything else its type's icon. */
function Thumb({ f, canSee }: { f: LibFile; canSee: boolean }) {
  const [failed, setFailed] = useState(false);
  if (fileType(f) === 'image' && canSee && !failed && f.status !== 'reading') {
    return <img className="libx-thumb-img" src={fileDownloadUrl(f.id, true)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
  }
  return <FileGlyph f={f} size={38} />;
}

export function Tag({ text, kind }: { text: string; kind: 'label' | 'keyword' }) {
  return (
    <span className="libx-tag" data-kind={kind} data-tone={kind === 'label' ? labelTone(text) : undefined} data-no-translate title={text}>
      {kind === 'keyword' ? '#' : ''}
      {text}
    </span>
  );
}

function Pill({ tone, children, title }: { tone: 'ok' | 'warn' | 'crit' | 'info' | 'ai'; children: ReactNode; title?: string }) {
  return (
    <span className="libx-pill" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

export function FileFlags({ f, maxTags = 3 }: { f: LibFile; maxTags?: number }) {
  const labels = f.labels ?? [];
  const keywords = f.keywords ?? [];
  const tags = [...labels.map((l) => ({ t: l, k: 'label' as const })), ...keywords.map((k) => ({ t: k, k: 'keyword' as const }))];
  return (
    <>
      {fileOrigin(f) === 'agent' && (
        <Pill tone="ai" title={f.agent_name ? `Made by ${f.agent_name}` : 'Made by AI'}>
          <RobotIcon size={11} weight="bold" aria-hidden="true" /> AI
        </Pill>
      )}
      {f.status === 'reading' && <Pill tone="info">Reading</Pill>}
      {f.status === 'failed' && <Pill tone="crit">Not read</Pill>}
      {f.quarantined && (
        <Pill tone="warn">
          <ShieldWarningIcon size={11} weight="bold" aria-hidden="true" /> Held back
        </Pill>
      )}
      {f.library && <Pill tone="ok">Guideline</Pill>}
      {f.review_status === 'waiting' && <Pill tone="info">Review</Pill>}
      {f.expired && <Pill tone="crit">Expired</Pill>}
      {tags.slice(0, maxTags).map((x) => (
        <Tag key={`${x.k}:${x.t}`} text={x.t} kind={x.k} />
      ))}
      {tags.length > maxTags && <span className="libx-tag-more">+{tags.length - maxTags}</span>}
    </>
  );
}

export function typeLabel(f: LibFile): string {
  const k = fileType(f);
  const ext = splitExt(f.name)[1].slice(1).toUpperCase();
  const label = FILE_TYPE_LABEL[k];
  return ext && k !== 'pdf' ? `${label} (${ext})` : label;
}

export interface ItemViewProps {
  item: Item;
  layout: Layout;
  selected: boolean;
  /** The one item the keyboard is on (tab stop). */
  current: boolean;
  /** Cut to the clipboard: faded until pasted. */
  cut: boolean;
  /** Open in the file panel. */
  active: boolean;
  dropOver: boolean;
  /** Show the folder it sits in (search results, filters, quick views). */
  showPath: boolean;
  /** Show the company (lists across companies). */
  showCompany?: boolean;
  /** Ticks show (something is selected). */
  selecting: boolean;
  canSee: boolean;
  renaming: boolean;
  onRename: (name: string | null) => void;
  onToggle: () => void;
  events: HTMLAttributes<HTMLDivElement>;
  menu: ReactNode;
}

export function ItemView(p: ItemViewProps) {
  const { item, layout } = p;
  const f = item.kind === 'file' ? item.file : null;
  const name = item.name;
  const sub = f && f.title && f.title !== f.name && f.title.toLowerCase() !== splitExt(f.name)[0].toLowerCase() ? f.title : null;
  const where = f ? f.folder || 'Top level' : item.kind === 'folder' && item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : 'Top level';
  const folderMeta = item.kind === 'folder' ? (item.files === 1 ? '1 file' : item.files ? `${item.files.toLocaleString('en-MY')} files` : 'Empty') : '';

  const check = (
    <input
      type="checkbox"
      className="libx-check"
      checked={p.selected}
      tabIndex={-1}
      onChange={p.onToggle}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label={`Select ${name}`}
      data-show={p.selecting || p.selected || undefined}
    />
  );
  const nameNode = p.renaming ? (
    <RenameBox value={f ? f.name : name} onDone={p.onRename} label={`New name for ${name}`} />
  ) : (
    <span className="libx-name" title={name} data-no-translate>
      {name}
    </span>
  );
  const common = {
    role: 'option' as const,
    'aria-selected': p.selected,
    'data-key': item.key,
    'aria-label': name,
    tabIndex: p.current ? 0 : -1,
    'data-selected': p.selected || undefined,
    'data-active': (p.active && !p.selected) || undefined,
    'data-over': p.dropOver || undefined,
    'data-cut': p.cut || undefined,
    ...p.events,
  };

  if (layout === 'grid') {
    return (
      <div {...common} className="libx-item libx-tile">
        <div className="libx-thumb">
          {f ? <Thumb f={f} canSee={p.canSee} /> : <FolderGlyph size={44} />}
          <span className="libx-tile-check">{check}</span>
          <span className="libx-tile-menu">{p.menu}</span>
        </div>
        <div className="libx-tile-text">
          {nameNode}
          <span className="libx-sub">
            {f ? `${kindLabel(f.kind) === 'Other' ? FILE_TYPE_LABEL[fileType(f)] : kindLabel(f.kind)} · ${fileSize(f.size)}` : `${folderMeta}${item.kind === 'folder' && item.size ? ` · ${fileSize(item.size)}` : ''}`}
          </span>
          {p.showPath && (
            <span className="libx-sub libx-where" data-no-translate>
              <FolderSimpleIcon size={11} aria-hidden="true" /> {where}
            </span>
          )}
        </div>
        {f && (
          <div className="libx-flags">
            <FileFlags f={f} maxTags={1} />
          </div>
        )}
      </div>
    );
  }

  if (layout === 'details') {
    return (
      <div {...common} className="libx-item libx-drow">
        <span className="libx-cell-check">{check}</span>
        <span className="libx-cell-name">
          {f ? <FileGlyph f={f} size={20} /> : <FolderGlyph size={20} />}
          <span className="libx-name-stack">
            {nameNode}
            {p.showPath ? (
              <span className="libx-sub" data-no-translate>
                {where}
              </span>
            ) : sub ? (
              <span className="libx-sub" data-no-translate>
                {sub}
              </span>
            ) : null}
          </span>
          {f?.quarantined ? <ShieldWarningIcon size={14} weight="bold" className="lib-crit" aria-label="Held back" /> : null}
        </span>
        <span className="libx-cell-tags">{f ? <FileFlags f={f} maxTags={2} /> : item.kind === 'folder' && item.flagged ? <Pill tone="warn">{item.flagged} held</Pill> : null}</span>
        <span className="libx-cell muted">{f ? typeLabel(f) : 'Folder'}</span>
        <span className="libx-cell libx-right muted lib-num">{f ? fileSize(f.size) : item.kind === 'folder' && item.size ? fileSize(item.size) : ''}</span>
        <span className="libx-cell muted lib-num" title={f ? new Date(f.created_at).toLocaleString('en-MY') : undefined}>
          {f ? ago(f.created_at) : folderMeta}
        </span>
        <span className="libx-cell muted" data-no-translate>
          {f ? (fileOrigin(f) === 'agent' ? f.agent_name || 'AI' : p.showCompany ? f.branch_name || '' : fileOrigin(f) === 'uploaded' ? 'Uploaded' : 'A person') : ''}
        </span>
        <span className="libx-cell-menu">{p.menu}</span>
      </div>
    );
  }

  return (
    <div {...common} className="libx-item libx-row">
      <span className="libx-cell-check">{check}</span>
      {f ? <FileGlyph f={f} size={26} /> : <FolderGlyph size={26} />}
      <span className="libx-row-text">
        {nameNode}
        <span className="libx-sub libx-meta">
          {f ? (
            <>
              <span>{kindLabel(f.kind) === 'Other' ? FILE_TYPE_LABEL[fileType(f)] : kindLabel(f.kind)}</span>
              <span>{fileSize(f.size)}</span>
              <span>{ago(f.created_at)}</span>
              {p.showCompany && f.branch_name ? <span data-no-translate>{f.branch_name}</span> : null}
            </>
          ) : (
            <span>
              {folderMeta}
              {item.kind === 'folder' && item.size ? ` · ${fileSize(item.size)}` : ''}
            </span>
          )}
          {p.showPath && (
            <span className="libx-where" data-no-translate>
              <FolderSimpleIcon size={11} aria-hidden="true" /> {where}
            </span>
          )}
        </span>
        {sub && !p.renaming ? (
          <span className="libx-sub libx-title-line" data-no-translate>
            {sub}
          </span>
        ) : null}
        {f && (
          <span className="libx-flags">
            <FileFlags f={f} />
          </span>
        )}
        {item.kind === 'folder' && item.flagged ? (
          <span className="libx-flags">
            <Pill tone="warn">{item.flagged === 1 ? '1 held back' : `${item.flagged} held back`}</Pill>
          </span>
        ) : null}
      </span>
      <span className="libx-cell-menu">{p.menu}</span>
    </div>
  );
}

/** The details view's headings: click one to sort by it, again to turn the order round. */
export function DetailsHeader({
  sort,
  dir,
  onSort,
  allSelected,
  someSelected,
  onSelectAll,
  madeBy,
}: {
  sort: SortField;
  dir: SortDir;
  onSort: (field: SortField) => void;
  allSelected: boolean;
  someSelected: boolean;
  onSelectAll: (on: boolean) => void;
  madeBy: string;
}) {
  const head = (field: SortField | null, label: string, right = false) => {
    if (!field) return <span className={right ? 'libx-right' : undefined}>{label}</span>;
    const on = sort === field;
    const Arrow = dir === 'asc' ? ArrowUpIcon : ArrowDownIcon;
    return (
      <button type="button" className={`libx-head-btn${right ? ' libx-right' : ''}`} data-on={on || undefined} aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : undefined} onClick={() => onSort(field)}>
        <span>{label}</span>
        {on ? <Arrow size={11} weight="bold" aria-hidden="true" /> : null}
      </button>
    );
  };
  return (
    <div className="libx-dhead" role="presentation">
      <span className="libx-cell-check">
        <input
          type="checkbox"
          className="libx-check"
          data-show
          checked={allSelected}
          ref={(el) => {
            if (el) el.indeterminate = someSelected && !allSelected;
          }}
          onChange={(e) => onSelectAll(e.target.checked)}
          aria-label="Select all"
        />
      </span>
      {head('name', 'Name')}
      {head(null, 'Labels')}
      {head('type', 'Type')}
      {head('size', 'Size', true)}
      {head('date', 'Added')}
      {head(null, madeBy)}
      <span />
    </div>
  );
}
