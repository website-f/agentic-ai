import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

type HNode = { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HNode[]; value?: string };

const kids = (n: HNode, tag: string) => (n.children ?? []).filter((c) => c.tagName === tag);
const text = (n: HNode): string => (n.type === "text" ? (n.value ?? "") : (n.children ?? []).map(text).join(""));

/**
 * Gives every table cell a `data-label` with its column header, so a narrow container (a phone,
 * a side sheet) can show a wide table as stacked label/value cards instead of scrolling sideways.
 */
function labelTableCells() {
  return (tree: HNode) => {
    const walk = (n: HNode) => {
      if (n.tagName === "table") {
        const headRow = kids(n, "thead").flatMap((h) => kids(h, "tr"))[0];
        const labels = headRow ? kids(headRow, "th").map((th) => text(th).trim()) : [];
        for (const tr of kids(n, "tbody").flatMap((b) => kids(b, "tr"))) {
          kids(tr, "td").forEach((td, i) => {
            if (labels[i]) td.properties = { ...td.properties, dataLabel: labels[i] };
          });
        }
        return;
      }
      n.children?.forEach(walk);
    };
    walk(tree);
  };
}

const FILE_ID = /(?:^|[^a-z0-9_])(fl_[0-9a-z]{10,40})(?![0-9a-z])/i;

/**
 * P162 (Fitri, 2 Dec 2026: the link to a finished file said "This agent is not here"): an agent often
 * links a saved file by its bare id (`fl_...`), a `sandbox:` path or the raw download. A bare id is
 * relative to /chat/<agent>, so it opened the chat for an agent called fl_.... Every link naming a
 * Library file opens the file itself in the browser (P200: Prima's Library, where it opened before,
 * is gone); any other relative link is dropped.
 */
export function chatHref(raw: string | undefined): string | undefined {
  const href = (raw ?? "").trim().replace(/^sandbox:/i, "");
  if (!href) return undefined;
  if (/^(https?:|mailto:|tel:)/i.test(href)) {
    try {
      if (new URL(href).origin !== window.location.origin) return href;
    } catch {
      return undefined;
    }
  }
  const id = FILE_ID.exec(href)?.[1];
  if (id && (/^[\w-]+$/.test(href) || /\/?api\/files\//.test(href) || /(^|\/)files?\//.test(href) || href.startsWith("[")))
    return `/api/files/${id.toLowerCase()}/download?inline=1`;
  if (/^(https?:|mailto:|tel:)/i.test(href)) return href;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (href.startsWith("#")) return href;
  return undefined; // a relative link would open under the chat's own address
}

/** Agent output and SOPs. Raw HTML is not rendered (react-markdown default), links open in a new tab. */
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("md min-w-0 text-[14px] leading-relaxed break-words [&>*:first-child]:mt-0!", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[labelTableCells]}
        // Links reach chatHref as written (it keeps only safe ones); everything else as usual.
        urlTransform={(url, key) => (key === "href" ? url : defaultUrlTransform(url))}
        components={{
          a: ({ href, children: c }) => {
            const to = chatHref(href);
            if (!to) return <span className="underline decoration-dotted underline-offset-2">{c}</span>;
            return (
              <a href={to} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-2 [overflow-wrap:anywhere]">
                {c}
              </a>
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
