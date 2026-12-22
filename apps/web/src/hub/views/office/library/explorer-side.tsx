/**
 * P154: the explorer's side (the office's library-hub/tree.tsx): the person's Library units (HR, Audit, Finance), the
 * company's (or unit's) folders as a tree, and the quick views. Folders take files and folders dropped on them (Ctrl or
 * Alt copies), folders can be dragged out of the tree, a right-click on a folder opens its menu, and the arrow keys
 * move through the tree (Right opens, Left closes or goes to the parent).
 */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { BuildingsIcon, CaretDownIcon, CaretRightIcon, UsersThreeIcon, type Icon } from '@phosphor-icons/react';
import { folderChain, type FolderNode, type OfficeUnit, type OfficeUnitKey } from '../../../api/office-library';
import { FolderGlyph } from './browse-common';
import type { MenuAt } from './explorer-menu';

export interface TreeDrop {
  accepts: (path: string, e: DragEvent) => boolean;
  onDrop: (path: string, e: DragEvent) => void;
  onDragStart?: (path: string, e: DragEvent) => void;
  onDragEnd?: () => void;
}

export interface QuickView {
  key: string;
  label: string;
  icon: Icon;
  /** A number at the right (files waiting to be looked at). */
  count?: number;
}

export interface SideProps {
  /** P212: the person's own files and the shared ones, above the units. */
  mine: QuickView[];
  units: OfficeUnit[];
  unitKey: OfficeUnitKey | null;
  /** The quick view open ('folders' for the folders). */
  view: string;
  views: QuickView[];
  folder: string;
  root: FolderNode;
  /** The company or unit shown (null: none chosen yet). */
  spaceName: string | null;
  isUnit: boolean;
  /** They open a company's folders too (not only units and their own files). */
  hasCompanies: boolean;
  total?: number;
  /** In a unit: its company, to go back to. */
  companyName?: string | null;
  onUnit: (k: OfficeUnitKey | null) => void;
  onFolder: (path: string) => void;
  onView: (v: string) => void;
  drop?: TreeDrop;
  onContext?: (path: string, at: MenuAt) => void;
}

/** Arrow keys between the tree's rows (buttons with data-tree-row). */
function treeKeys(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-tree-row]'));
  const i = rows.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  const j = e.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : e.key === 'ArrowUp' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : rows.length - 1;
  rows[j]?.focus();
}

export function SideBody(p: SideProps) {
  const inFolders = p.view === 'folders';
  const quick = (v: QuickView) => (
    <button key={v.key} type="button" data-tree-row className="libx-side-row" aria-current={p.view === v.key ? 'true' : undefined} onClick={() => p.onView(v.key)}>
      <v.icon size={17} weight="duotone" aria-hidden="true" />
      <span className="libx-side-label">{v.label}</span>
      {!!v.count && <span className="libx-side-n lib-num">{v.count}</span>}
    </button>
  );
  return (
    <nav className="libx-side-body" aria-label="Library folders" onKeyDown={treeKeys}>
      <div className="libx-side-group">
        <h3>My Library</h3>
        {p.mine.map(quick)}
      </div>
      {p.units.length > 0 && (
        <div className="libx-side-group">
          <h3>Central departments</h3>
          {p.units.map((u) => (
            <button key={u.key} type="button" data-tree-row className="libx-side-row" aria-current={inFolders && p.unitKey === u.key ? 'true' : undefined} onClick={() => p.onUnit(u.key)}>
              <UsersThreeIcon size={17} weight="duotone" aria-hidden="true" />
              <span className="libx-side-label">{u.label}</span>
              {u.files > 0 && <span className="libx-side-n lib-num">{u.files}</span>}
            </button>
          ))}
        </div>
      )}
      {(p.spaceName || p.hasCompanies) && (
        <div className="libx-side-group">
          <h3>{p.isUnit ? 'Department folders' : 'Company folders'}</h3>
          {p.spaceName ? (
            <>
              <RootRow {...p} />
              <FolderTree root={p.root} folder={inFolders ? p.folder : null} onPick={p.onFolder} drop={p.drop} onContext={p.onContext} />
              {p.isUnit && p.companyName && (
                <button type="button" data-tree-row className="libx-side-row" onClick={() => p.onUnit(null)}>
                  <BuildingsIcon size={17} weight="duotone" aria-hidden="true" />
                  <span className="libx-side-label" data-no-translate>
                    {p.companyName}
                  </span>
                </button>
              )}
            </>
          ) : (
            <p className="muted small libx-side-note">Pick a company to see its folders.</p>
          )}
        </div>
      )}
      <div className="libx-side-group">
        <h3>Quick views</h3>
        {p.views.map(quick)}
      </div>
    </nav>
  );
}

function RootRow(p: SideProps) {
  const [over, setOver] = useState(false);
  const d = p.drop;
  return (
    <button
      type="button"
      data-tree-row
      className="libx-side-row"
      aria-current={p.view === 'folders' && !p.folder ? 'true' : undefined}
      data-over={over || undefined}
      onClick={() => p.onFolder('')}
      onContextMenu={
        p.onContext
          ? (e) => {
              e.preventDefault();
              p.onContext!('', { x: e.clientX, y: e.clientY });
            }
          : undefined
      }
      onDragOver={
        d
          ? (e) => {
              if (d.accepts('', e)) {
                e.preventDefault();
                setOver(true);
              }
            }
          : undefined
      }
      onDragLeave={() => setOver(false)}
      onDrop={
        d
          ? (e) => {
              e.preventDefault();
              setOver(false);
              d.onDrop('', e);
            }
          : undefined
      }
    >
      {p.isUnit ? <UsersThreeIcon size={17} weight="duotone" aria-hidden="true" /> : <BuildingsIcon size={17} weight="duotone" aria-hidden="true" />}
      <span className="libx-side-label" data-no-translate>
        {p.spaceName}
      </span>
      {p.total !== undefined && <span className="libx-side-n lib-num">{p.total}</span>}
    </button>
  );
}

export function FolderTree({
  root,
  folder,
  onPick,
  drop,
  onContext,
}: {
  root: FolderNode;
  folder: string | null;
  onPick: (p: string) => void;
  drop?: TreeDrop;
  onContext?: (path: string, at: MenuAt) => void;
}) {
  const [openSet, setOpenSet] = useState<Set<string>>(() => new Set(folderChain(folder ?? '')));
  useEffect(() => {
    if (folder) setOpenSet((s) => new Set([...s, ...folderChain(folder).slice(0, -1)]));
  }, [folder]);
  const toggle = (p: string, on?: boolean) =>
    setOpenSet((s) => {
      const n = new Set(s);
      const now = on ?? !n.has(p);
      if (now) n.add(p);
      else n.delete(p);
      return n;
    });
  const [over, setOver] = useState<string | null>(null);
  const hover = useRef<{ path: string; t: ReturnType<typeof setTimeout> } | null>(null);
  const rows: ReactNode[] = [];
  const walk = (n: FolderNode, depth: number, parent: string) => {
    for (const c of n.children) {
      const isOpen = openSet.has(c.path);
      rows.push(
        <div key={c.path} className="libx-tree-row" style={{ paddingLeft: `${2 + depth * 14}px` }} role="treeitem" aria-expanded={c.children.length ? isOpen : undefined} aria-level={depth + 1}>
          {c.children.length ? (
            <button type="button" tabIndex={-1} className="libx-tree-caret" aria-label={isOpen ? `Close ${c.name}` : `Open ${c.name}`} onClick={() => toggle(c.path)}>
              {isOpen ? <CaretDownIcon size={12} /> : <CaretRightIcon size={12} />}
            </button>
          ) : (
            <span className="libx-tree-caret" aria-hidden="true" />
          )}
          <button
            type="button"
            data-tree-row
            className="libx-side-row"
            aria-current={folder === c.path ? 'true' : undefined}
            data-over={over === c.path || undefined}
            title={c.path}
            draggable={!!drop?.onDragStart}
            onClick={() => onPick(c.path)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' && c.children.length) {
                e.preventDefault();
                toggle(c.path, true);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                if (isOpen) toggle(c.path, false);
                else if (parent) {
                  const el = e.currentTarget.closest('.libx-side-body')?.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(parent)}"]`);
                  el?.focus();
                }
              }
            }}
            data-tree-path={c.path}
            onContextMenu={
              onContext
                ? (e) => {
                    e.preventDefault();
                    onContext(c.path, { x: e.clientX, y: e.clientY });
                  }
                : undefined
            }
            onDragStart={drop?.onDragStart ? (e) => drop.onDragStart!(c.path, e) : undefined}
            onDragEnd={drop?.onDragEnd}
            onDragOver={
              drop
                ? (e) => {
                    if (!drop.accepts(c.path, e)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setOver(c.path);
                    // Hovering over a closed folder opens it, as in a file manager.
                    if (c.children.length && !isOpen && hover.current?.path !== c.path) {
                      if (hover.current) clearTimeout(hover.current.t);
                      hover.current = { path: c.path, t: setTimeout(() => toggle(c.path, true), 700) };
                    }
                  }
                : undefined
            }
            onDragLeave={() => {
              setOver((o) => (o === c.path ? null : o));
              if (hover.current?.path === c.path) {
                clearTimeout(hover.current.t);
                hover.current = null;
              }
            }}
            onDrop={
              drop
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOver(null);
                    drop.onDrop(c.path, e);
                  }
                : undefined
            }
          >
            <FolderGlyph size={16} open={folder === c.path} />
            <span className="libx-side-label" data-no-translate>
              {c.name}
            </span>
            {c.files > 0 && <span className="libx-side-n lib-num">{c.files}</span>}
          </button>
        </div>,
      );
      if (isOpen) walk(c, depth + 1, c.path);
    }
  };
  walk(root, 0, '');
  return (
    <div className="libx-tree" role="tree" aria-label="Folders">
      {rows}
    </div>
  );
}
