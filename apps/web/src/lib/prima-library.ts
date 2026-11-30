/** P153 (Fitri, 30 Nov 2026: "move library from agentic to prima, same with form and reports, all in prima"): the
 * Library, Forms and Reports are Prima screens now (apps/prima/apps/web/src/views/OfficeLibrary.tsx, office/Forms.tsx,
 * office/Reports.tsx), drawn by Prima and calling this office's API. Every office address that opened them (the sidebar,
 * the AI's file links, bookmarks) opens the same thing inside Prima instead. P154 (Fitri, 1 Dec 2026: "when i said move
 * the library means in agentic remove it"): the office's own pages are gone; there is no way back to them.
 * Returns the Prima hash (without '#') for an office address, or null when it is not one of them. */
export function primaDocsHash(pathname: string, search: Record<string, unknown>): string | null {
  const s = (k: string) => (typeof search[k] === "string" && search[k] ? String(search[k]) : "");
  const enc = encodeURIComponent;
  /** "<tab>?a=1&b=2" with the given address parts that are set, as one encoded hash part. */
  const withQuery = (tab: string, keys: string[]) => {
    const q = new URLSearchParams();
    for (const k of keys) if (s(k)) q.set(k, s(k));
    const qs = q.toString();
    return qs ? enc(`${tab}?${qs}`) : tab;
  };
  switch (pathname.replace(/\/+$/, "")) {
    case "/files":
    case "/explorer":
      if (s("f")) return `library/f:${enc(s("f"))}`;
      if (s("folder")) return `library/folder:${enc(s("folder"))}`;
      if (["hr", "audit", "finance"].includes(s("unit"))) return `library/unit:${s("unit")}`;
      return "library";
    case "/documents":
      if (s("d")) return `library/d:${enc(s("d"))}`;
      if (s("view") === "review") return "library/review";
      return "library/documents";
    case "/library":
      // The way back from the Microsoft sign-in for SharePoint folders (?ms=connected&msg=...) keeps its message.
      return `library/${withQuery("guidelines", ["ms", "msg"])}`;
    case "/templates":
      return "library/templates";
    case "/packs":
      return s("p") ? `library/p:${enc(s("p"))}` : "library/packs";
    case "/company-kit":
      return s("b") ? `library/kit:${enc(s("b"))}` : "library/kit";
    case "/search":
      return `library/${withQuery("search", ["q", "type", "kind", "dept", "source"])}`;
    case "/sops":
      return s("sop") ? `library/sop:${enc(s("sop"))}` : "library/sops";
    case "/handoffs":
      return "library/handoffs";
    case "/forms":
      return s("form") ? `forms/${enc(s("form"))}` : ["todo", "all", "archived"].includes(s("tab")) ? `forms/${s("tab")}` : "forms";
    case "/reports":
      return s("r") ? `aireports/${enc(s("r"))}` : "aireports";
    default:
      return null;
  }
}
