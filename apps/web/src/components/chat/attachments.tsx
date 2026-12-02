/** P159: files in a chat. The paperclip (or a drop, or Ctrl+V) uploads them to your own
 * workspace (POST /api/desk/files); their ids go with the next message (file_ids) and the agent
 * reads them. The message keeps them (meta.attachments), shown as chips in the conversation. */
import { PaperclipIcon, XIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { FileGlyph } from "@/components/file-drop";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { uploadToDesk } from "@/lib/desk";
import { pastedImages } from "@/lib/people-tasks";
import { cn } from "@/lib/utils";

export interface ChatAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** At most this many files on one message (the API's limit). */
export const MAX_ATTACH = 10;

export function useChatAttachments() {
  const t = useT();
  const [items, setItems] = useState<ChatAttachment[]>([]);
  const [busy, setBusy] = useState(0);
  const add = async (files: File[]) => {
    const room = MAX_ATTACH - items.length - busy;
    if (files.length > room) toast.error(t("Up to {n} files on one message.", { n: MAX_ATTACH }));
    const list = files.slice(0, Math.max(0, room));
    if (!list.length) return;
    setBusy((n) => n + list.length);
    for (const f of list) {
      try {
        const up = await uploadToDesk(f);
        setItems((xs) => (xs.some((x) => x.id === up.id) ? xs : [...xs, { id: up.id, name: up.name, mime: up.mime || f.type, size: up.size }]));
      } catch (e) {
        toast.error(t("{name}: {why}", { name: f.name, why: errorMessage(e) }));
      }
      setBusy((n) => n - 1);
    }
  };
  const remove = (id: string) => setItems((xs) => xs.filter((x) => x.id !== id));
  return { items, busy, add, remove, set: setItems, clear: () => setItems([]) };
}

/** Files from a paste: screenshots get a readable name, other files keep theirs. */
export function pastedFiles(e: { clipboardData: DataTransfer | null }): File[] {
  const others = Array.from(e.clipboardData?.files ?? []).filter((f) => !f.type.startsWith("image/"));
  return [...pastedImages(e), ...others];
}

export function AttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }} />
      <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0 rounded-full text-muted hover:text-fg" disabled={disabled}
        onClick={() => input.current?.click()} aria-label={t("Attach files")} title={t("Attach files")}>
        <PaperclipIcon size={19} />
      </Button>
    </>
  );
}

function sizeOf(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** The files waiting to go with the next message (each can be taken off). */
export function PendingAttachments({ items, busy, onRemove }: { items: ChatAttachment[]; busy: number; onRemove: (id: string) => void }) {
  const t = useT();
  if (!items.length && !busy) return null;
  return (
    <ul aria-label={t("Attached files")} className="mx-auto flex max-w-[808px] flex-wrap gap-1.5 px-3 pt-2 sm:px-6">
      {items.map((a) => (
        <li key={a.id} className="flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border bg-surface-2/60 pr-1 pl-2.5 text-[12.5px]">
          <FileGlyph mime={a.mime} size={15} />
          <span className="min-w-0 truncate">{a.name}</span>
          <span className="shrink-0 text-[11px] text-muted">{sizeOf(a.size)}</span>
          <button type="button" onClick={() => onRemove(a.id)} aria-label={t("Remove {name}", { name: a.name })}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-danger">
            <XIcon size={13} />
          </button>
        </li>
      ))}
      {busy ? (
        <li className="flex h-9 items-center gap-2 rounded-full border border-dashed border-border px-3 text-[12.5px] text-muted" aria-live="polite">
          <span className="size-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          {t("Uploading {n} file(s)…", { n: busy })}
        </li>
      ) : null}
    </ul>
  );
}

/** The files a sent message carried, under its words. */
export function SentAttachments({ items, onAccent }: { items: ChatAttachment[]; onAccent?: boolean }) {
  if (!items.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap justify-end gap-1.5">
      {items.map((a) => (
        <li key={a.id} className="min-w-0 max-w-full">
          <Link to="/files" search={{ f: a.id } as never}
            className={cn("flex h-8 min-w-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px]",
              onAccent ? "border-accent-fg/30 bg-accent-fg/10 text-accent-fg hover:bg-accent-fg/20" : "border-border bg-surface text-fg hover:border-accent/50")}>
            <FileGlyph mime={a.mime} size={14} />
            <span className="min-w-0 truncate">{a.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
