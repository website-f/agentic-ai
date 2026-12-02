/**
 * P154: what the explorer does to files and folders (the office's explorer/ops.ts), shared by the folder tree (drops),
 * the file area (drops, menus, keys, the clipboard) and the selection bar. Every change refreshes the open lists and
 * says in a short message what moved where; the office checks every permission again and its refusal is shown.
 */
import { useContext } from 'react';
import { RefreshContext, useToast } from '../../../ui';
import { OfficeError } from '../../../api/office';
import { baseName, cleanFolder, joinPath, library, notThere, parentOf, type FolderNode, type LibFile, type Space } from '../../../api/office-library';
import { itemsWord } from './browse-common';
import { planPaste, skippedWords, type ClipItem, type Clipboard } from './explorer-logic';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const chunks = <T,>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export type ExplorerOps = ReturnType<typeof useExplorerOps>;

export function useExplorerOps(space: Space | null, root: FolderNode, spaceName: string) {
  const toast = useToast();
  const { bump } = useContext(RefreshContext);
  const placeName = (path: string) => cleanFolder(path) || spaceName || 'the top level';

  /** Every folder path at or under `path`, from the tree. */
  const foldersUnder = (path: string): string[] => {
    const out: string[] = [];
    const walk = (n: FolderNode) => {
      if (n.path === path || n.path.startsWith(`${path}/`)) out.push(n.path);
      n.children.forEach(walk);
    };
    walk(root);
    return out.length ? out : [path];
  };

  const moveFilesTo = async (ids: string[], dest: string) => {
    for (const part of chunks(ids, 500)) {
      try {
        await library.move(part, dest);
      } catch (e) {
        if (!notThere(e)) throw e;
        for (const id of part) await library.patch(id, { folder: dest });
      }
    }
  };

  const copyFilesTo = async (ids: string[], dest: string): Promise<{ copied: number; skipped: number }> => {
    let copied = 0;
    let skipped = 0;
    for (const part of chunks(ids, 200)) {
      const r = await library.copy(part, dest);
      copied += r.copied ?? part.length;
      skipped += Array.isArray(r.skipped) ? r.skipped.length : 0;
    }
    return { copied, skipped };
  };

  /** A folder and everything in it, copied to `to` (empty folders too). */
  const copyFolder = async (from: string, to: string) => {
    if (!space) return { copied: 0, skipped: 0 };
    for (const p of foldersUnder(from)) await library.createFolder(space, joinPath(to, p.slice(from.length + 1))).catch(() => undefined);
    const all: LibFile[] = [];
    let cursor: string | null = null;
    do {
      const page = await library.files({ branchId: space.branchId, departmentId: space.departmentId, folder: from, recursive: true, limit: 200, cursor });
      all.push(...page.items);
      cursor = page.next;
    } while (cursor && all.length < 5000);
    const byFolder = new Map<string, string[]>();
    for (const f of all) {
      const rest = cleanFolder(f.folder ?? '').slice(from.length + 1);
      const into = joinPath(to, rest);
      byFolder.set(into, [...(byFolder.get(into) ?? []), f.id]);
    }
    let copied = 0;
    let skipped = 0;
    for (const [into, ids] of byFolder) {
      const r = await copyFilesTo(ids, into);
      copied += r.copied;
      skipped += r.skipped;
    }
    return { copied, skipped };
  };

  /** Move (cut) or copy items into `dest` of this space. Returns false when nothing could go. */
  const transfer = async (mode: Clipboard['mode'], items: ClipItem[], dest: string, opts: { quiet?: boolean } = {}): Promise<boolean> => {
    if (!space) return false;
    const plan = planPaste({ mode, items }, dest, root);
    const notes = skippedWords(plan);
    if (!plan.files.length && !plan.folders.length) {
      if (!opts.quiet) toast(notes.join(' ') || (mode === 'cut' ? 'They are already in this folder.' : 'Nothing to copy here.'));
      return false;
    }
    const where = placeName(dest);
    try {
      if (mode === 'cut') {
        if (plan.files.length) await moveFilesTo(plan.files, dest);
        for (const f of plan.folders) await library.renameFolder(space, f.from, f.to);
        toast([`Moved ${itemsWord(plan.files.length, plan.folders.length)} to ${where}.`, ...notes].join(' '));
      } else {
        let skipped = 0;
        let copied = 0;
        if (plan.files.length) {
          const r = await copyFilesTo(plan.files, dest);
          skipped += r.skipped;
          copied += r.copied;
        }
        for (const f of plan.folders) {
          const r = await copyFolder(f.from, f.to);
          skipped += r.skipped;
        }
        toast(
          [
            `Copied ${itemsWord(copied, plan.folders.length)} to ${where}.`,
            skipped ? `${skipped} held back could not be copied.` : '',
            ...notes,
          ]
            .filter(Boolean)
            .join(' '),
        );
      }
      return true;
    } catch (e) {
      toast(e instanceof OfficeError && e.status === 404 ? 'This office server cannot do that yet. Update it, then try again.' : errText(e));
      return false;
    } finally {
      bump();
    }
  };

  const newFolder = async (parent: string, name: string): Promise<string | null> => {
    if (!space) return null;
    const path = joinPath(parent, name.trim());
    try {
      await library.createFolder(space, path);
      toast(`Folder ${name.trim()} made.`);
      return path;
    } catch (e) {
      toast(errText(e));
      return null;
    } finally {
      bump();
    }
  };

  const renameFolderTo = async (path: string, name: string): Promise<string | null> => {
    if (!space) return null;
    const to = joinPath(parentOf(path), name.trim());
    if (to === path) return path;
    try {
      await library.renameFolder(space, path, to);
      toast(`Renamed to ${name.trim()}.`);
      return to;
    } catch (e) {
      toast(errText(e));
      return null;
    } finally {
      bump();
    }
  };

  const renameFileTo = async (f: LibFile, name: string): Promise<boolean> => {
    const clean = name.trim();
    if (!clean || clean === f.name) return true;
    try {
      await library.rename(f.id, clean);
      toast(`Renamed to ${clean}.`);
      return true;
    } catch (e) {
      toast(errText(e));
      return false;
    } finally {
      bump();
    }
  };

  /** Delete files, and folders that hold nothing; a folder with files in it is explained. */
  const remove = async (files: LibFile[], folders: string[]): Promise<string[]> => {
    const problems: string[] = [];
    let gone = 0;
    if (files.length) {
      try {
        for (const part of chunks(files.map((f) => f.id), 200)) {
          const r = await library.deleteFiles(part);
          gone += r.files;
          if (r.skipped.length) problems.push(`${r.skipped.length} could not be deleted: not yours to delete, or already gone.`);
        }
      } catch (e) {
        if (!notThere(e)) problems.push(errText(e));
        else
          for (const f of files) {
            try {
              await library.deleteFile(f.id);
              gone += 1;
            } catch (err) {
              problems.push(`${f.name}: ${errText(err)}`);
            }
          }
      }
    }
    let foldersGone = 0;
    for (const p of folders) {
      if (!space) break;
      try {
        await library.deleteFolder(space, p);
        foldersGone += 1;
      } catch (e) {
        problems.push(e instanceof OfficeError && e.status === 409 ? `${baseName(p)} is not empty. Move or delete what is inside it first.` : errText(e));
      }
    }
    bump();
    if (gone || foldersGone) toast([`Deleted ${itemsWord(gone, foldersGone)}.`, ...problems].join(' '));
    else if (problems.length) toast(problems.join(' '));
    return problems;
  };

  /**
   * P159: a folder and every file in it, in one go ("Delete the folder and its files"). `files` is how many the person
   * saw in it; the office refuses when that changed. Returns false when nothing was done.
   */
  const removeFolderEverything = async (path: string, files: number): Promise<boolean> => {
    if (!space) return false;
    try {
      const r = await library.deleteFolderEverything(space, path, files);
      const name = baseName(path);
      const done = r.deleted === 1 ? '1 file deleted.' : `${r.deleted} files deleted.`;
      if (r.folder_deleted) toast(`Deleted ${name} and everything in it. ${done}`);
      else {
        const why = [
          r.not_allowed ? (r.not_allowed === 1 ? '1 is not yours to delete' : `${r.not_allowed} are not yours to delete`) : '',
          r.held_back ? (r.held_back === 1 ? '1 is held back for review' : `${r.held_back} are held back for review`) : '',
        ].filter(Boolean);
        toast(`${done} ${name} stays: ${r.left === 1 ? '1 file is' : `${r.left} files are`} still in it${why.length ? ` (${why.join(', ')})` : ''}.`);
      }
      return true;
    } catch (e) {
      toast(e instanceof OfficeError && e.status === 404 ? 'This office server cannot do that yet. Update it, then try again.' : errText(e));
      return false;
    } finally {
      bump();
    }
  };

  const addToGuidelines = async (fs: LibFile[]) => {
    let ok = 0;
    let held = 0;
    const problems: string[] = [];
    for (const f of fs) {
      if (f.quarantined) {
        held += 1;
        continue;
      }
      try {
        await library.setGuideline(f.id, true, { branch_id: f.branch_id ?? space?.branchId ?? null, department_id: f.department_id ?? null });
        ok += 1;
      } catch (e) {
        problems.push(`${f.name}: ${errText(e)}`);
      }
    }
    bump();
    toast(
      [ok ? (ok === 1 ? '1 file added to the guidelines.' : `${ok} files added to the guidelines.`) : '', held ? `${held} held back left out.` : '', ...problems]
        .filter(Boolean)
        .join(' ') || 'Nothing was added.',
    );
  };

  return { transfer, newFolder, renameFolderTo, renameFileTo, remove, removeFolderEverything, addToGuidelines, placeName, copyFilesTo };
}
