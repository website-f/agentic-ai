/** P153 (Fitri, 30 Nov 2026: "move library from agentic to prima, same with form and reports, all in prima"): the
 * Library, Forms and Reports are Prima screens now (apps/prima/apps/web/src/views/OfficeLibrary.tsx, office/Forms.tsx,
 * office/Reports.tsx), drawn by Prima and calling this office's API. Every office address that opened them (the sidebar,
 * the AI's file links, bookmarks) opens the same thing inside Prima instead. `?classic=1` keeps the office's own page.
 * Returns the Prima hash (without '#') for an office address, or null when it stays in the office. */
export function primaDocsHash(pathname: string, search: Record<string, unknown>): string | null {
  if (search.classic) return null;
  const s = (k: string) => (typeof search[k] === "string" && search[k] ? String(search[k]) : "");
  const enc = encodeURIComponent;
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
      return "library/guidelines";
    case "/templates":
      return "library/templates";
    case "/packs":
      return s("p") ? `library/p:${enc(s("p"))}` : "library/packs";
    case "/company-kit":
      return "library/kit";
    case "/search":
      return "library/search";
    case "/sops":
      return "library/sops";
    case "/forms":
      return s("form") ? `forms/${enc(s("form"))}` : "forms";
    case "/reports":
      return s("r") ? `aireports/${enc(s("r"))}` : "aireports";
    default:
      return null;
  }
}
