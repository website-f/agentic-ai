/** P181m: the memory map. Entity pages (the companies, people and sites the office's facts keep
 * naming) and the pages linked with them, as an interactive graph: colour by kind, dashed lines
 * for links the brain found itself, solid for written [[links]]. Click a dot for what is true
 * now, what is no longer true and who links to it (GET /api/brain/entity); a dot with more
 * links than shown grows its neighbourhood on click (GET /api/brain/entity-graph?around=).
 * At most MAP_LIMIT dots at first (more on request), so it stays fast. Phones get a list. */
import { ArrowSquareOutIcon, CornersOutIcon, GraphIcon, MinusIcon, PlusIcon, TreeStructureIcon } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Segmented } from "@/components/ui/segmented";
import { SideSheet } from "@/components/ui/side-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { entityQuery, MAP_KIND, MAP_LIMIT, mapAroundQuery, memoryMapQuery, type MapNode, type MemoryMap } from "@/lib/brain";
import { useIsPhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";

type Node = MapNode & SimulationNodeDatum;
type Edge = SimulationLinkDatum<Node> & { auto: boolean };
interface View { k: number; x: number; y: number }

const MAX_LIMIT = 300;
const MIN_K = 0.2;
const MAX_K = 4;
const DRAG_PX = 4;

const NOTHING_GROWN: { key: string; maps: MemoryMap[]; paths: string[] } = { key: "", maps: [], paths: [] };

const radius = (n: MapNode) => (n.kind === "entity" ? 7 : 5) + Math.min(9, Math.sqrt(n.degree) * 2.2);

function cssColor(el: Element, value: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(value);
  return m?.[1] ? getComputedStyle(el).getPropertyValue(m[1]).trim() || "#888" : value;
}

/** The first map plus every neighbourhood opened since; "more" counts what is still hidden. */
export function mergeMaps(base: MemoryMap, extra: MemoryMap[]): MemoryMap {
  const nodes = new Map<string, MapNode>();
  const edges = new Map<string, MemoryMap["edges"][number]>();
  for (const m of [base, ...extra]) {
    for (const n of m.nodes) if (!nodes.has(n.id)) nodes.set(n.id, { ...n });
    for (const e of m.edges) edges.set(`${e.source}\u0000${e.target}`, e);
  }
  const shown = new Map<string, number>();
  for (const e of edges.values()) {
    shown.set(e.source, (shown.get(e.source) ?? 0) + 1);
    shown.set(e.target, (shown.get(e.target) ?? 0) + 1);
  }
  for (const n of nodes.values()) n.more = Math.max(0, n.degree - (shown.get(n.id) ?? 0));
  return { nodes: [...nodes.values()], edges: [...edges.values()], total: Math.max(base.total, nodes.size), truncated: base.truncated };
}

function EntityPanel({ path, onOpenPage, onSelect, onExpand, more }: {
  path: string;
  onOpenPage: (path: string) => void;
  onSelect: (path: string) => void;
  onExpand?: () => void;
  more: number;
}) {
  const t = useT();
  const q = useQuery(entityQuery(path));
  const d = q.data;
  if (q.isLoading) return <Skeleton className="h-48 rounded-[var(--radius-md)]" />;
  if (q.error || !d) return <p role="alert" className="text-[13px] text-danger">{errorMessage(q.error)}</p>;
  const link = (p: string | null, label: string, auto?: boolean) => (
    <li key={`${p}-${label}`} className="min-w-0">
      {p ? (
        <button type="button" className="text-left text-accent break-words hover:underline" onClick={() => onSelect(p)}>{label}</button>
      ) : <span className="text-muted">{label}</span>}
      {auto ? <span className="text-[11.5px] text-muted"> · {t("found by the brain")}</span> : null}
    </li>
  );
  return (
    <div className="grid min-w-0 gap-4 text-[13px]">
      <div className="flex flex-wrap gap-1.5">
        {d.path ? <Button size="sm" variant="outline" className="max-sm:h-9" onClick={() => onOpenPage(d.path!)}><ArrowSquareOutIcon size={14} /> {t("Open page")}</Button> : null}
        {onExpand && more > 0 ? <Button size="sm" variant="outline" className="max-sm:h-9" onClick={onExpand}><TreeStructureIcon size={14} /> {t("Show {n} more links", { n: more })}</Button> : null}
      </div>
      <section className="grid gap-1.5" aria-label={t("True now")}>
        <h3 className="text-[12.5px] font-semibold">{t("True now")} <span className="font-normal text-muted">{d.facts_now.length}</span></h3>
        {d.facts_now.length ? (
          <ul className="grid gap-1.5">
            {d.facts_now.slice(0, 25).map((f) => (
              <li key={f.id} className="break-words">{f.text} <span className="text-[11.5px] text-muted">{t("since {day}", { day: f.since })}</span></li>
            ))}
          </ul>
        ) : <p className="text-muted">{t("No facts name it yet.")}</p>}
      </section>
      {d.facts_before.length ? (
        <section className="grid gap-1.5" aria-label={t("No longer true")}>
          <h3 className="text-[12.5px] font-semibold">{t("No longer true")} <span className="font-normal text-muted">{d.facts_before.length}</span></h3>
          <ul className="grid gap-1.5">
            {d.facts_before.slice(0, 10).map((f) => (
              <li key={f.id} className="break-words">
                <span className="text-muted line-through decoration-muted/60">{f.text}</span>{" "}
                <span className="text-[11.5px] text-muted">{t("{from} to {to}", { from: f.since, to: f.until ?? "" })}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {d.backlinks.length ? (
        <section className="grid gap-1.5" aria-label={t("Linked from")}>
          <h3 className="text-[12.5px] font-semibold">{t("Linked from")} <span className="font-normal text-muted">{d.backlinks.length}</span></h3>
          <ul className="grid gap-1">{d.backlinks.slice(0, 30).map((b) => link(b.path, b.title || b.path, b.auto))}</ul>
        </section>
      ) : null}
      {d.links.length ? (
        <section className="grid gap-1.5" aria-label={t("Links to")}>
          <h3 className="text-[12.5px] font-semibold">{t("Links to")} <span className="font-normal text-muted">{d.links.length}</span></h3>
          <ul className="grid gap-1">{d.links.slice(0, 30).map((l) => link(l.path, l.title || l.name, l.auto))}</ul>
        </section>
      ) : null}
      {d.named_with.length ? (
        <section className="grid gap-1.5" aria-label={t("Named with")}>
          <h3 className="text-[12.5px] font-semibold">{t("Named with")}</h3>
          <ul className="grid gap-1">{d.named_with.map((n) => link(n.path, n.title))}</ul>
        </section>
      ) : null}
    </div>
  );
}

function MapCanvas({ graph, selected, onPick }: { graph: MemoryMap; selected: string | null; onPick: (n: MapNode) => void }) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [grabbing, setGrabbing] = useState(false);
  const view = useRef<View>({ k: 1, x: 0, y: 0 });
  const pos = useRef(new Map<string, { x: number; y: number }>());
  const nodesRef = useRef<Node[]>([]);
  const selRef = useRef<string | null>(selected);
  const redraw = useRef<() => void>(() => {});
  const sim = useRef<Simulation<Node, Edge> | null>(null);
  const gesture = useRef<{ kind: "pan" | "node"; node?: Node; startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    selRef.current = selected;
    redraw.current();
  }, [selected]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !size.w || !size.h) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    // Dots keep where they were when the map grows; new ones start beside a neighbour.
    const known = pos.current;
    const nodes: Node[] = graph.nodes.map((n) => ({ ...n, ...(known.get(n.id) ?? {}) }));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges: Edge[] = graph.edges
      .filter((e) => byId.has(e.source) && byId.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, auto: e.auto }));
    for (const n of nodes) {
      if (n.x !== undefined) continue;
      const e = edges.find((x) => x.source === n.id || x.target === n.id);
      const other = e ? byId.get((e.source === n.id ? e.target : e.source) as string) : undefined;
      if (other?.x !== undefined && other.y !== undefined) {
        n.x = other.x + (Math.random() - 0.5) * 60;
        n.y = other.y + (Math.random() - 0.5) * 60;
      }
    }
    nodesRef.current = nodes;
    const labelAll = nodes.length <= 30;

    const draw = () => {
      const { k, x, y } = view.current;
      const root = document.documentElement;
      const surface = cssColor(root, "var(--surface)");
      const sel = selRef.current;
      const near = new Set<string>(sel ? [sel] : []);
      if (sel) for (const e of edges) {
        const s = (e.source as Node).id, d = (e.target as Node).id;
        if (s === sel) near.add(d);
        if (d === sel) near.add(s);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.w, size.h);
      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
      for (const auto of [false, true]) {
        ctx.setLineDash(auto ? [4 / k, 3 / k] : []);
        ctx.beginPath();
        for (const e of edges) {
          if (e.auto !== auto) continue;
          const s = e.source as Node, d = e.target as Node;
          ctx.moveTo(s.x ?? 0, s.y ?? 0);
          ctx.lineTo(d.x ?? 0, d.y ?? 0);
        }
        ctx.lineWidth = 1 / k;
        ctx.strokeStyle = cssColor(root, "var(--border)");
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const n of nodes) {
        const r = radius(n);
        ctx.globalAlpha = sel && !near.has(n.id) ? 0.3 : 1;
        ctx.beginPath();
        ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, Math.PI * 2);
        ctx.fillStyle = cssColor(root, MAP_KIND[n.kind]?.color ?? "var(--series-other)");
        ctx.fill();
        ctx.lineWidth = (n.id === sel ? 3 : 2) / k;
        ctx.strokeStyle = n.id === sel ? cssColor(root, "var(--fg)") : surface;
        ctx.stroke();
        if (n.more > 0) {
          // More links than shown: a thin outer ring says "click to grow".
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r + 3 / k, 0, Math.PI * 2);
          ctx.lineWidth = 1 / k;
          ctx.strokeStyle = cssColor(root, "var(--text-muted)");
          ctx.stroke();
        }
      }
      ctx.font = `500 ${11.5 / k}px Geist Variable, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const every = labelAll || k >= 1.3;
      for (const n of nodes) {
        if (!every && n.kind !== "entity" && !near.has(n.id)) continue;
        ctx.globalAlpha = sel && !near.has(n.id) ? 0.35 : 1;
        const label = n.title.length > 28 ? `${n.title.slice(0, 27)}…` : n.title;
        const ly = (n.y ?? 0) + radius(n) + 4 / k;
        ctx.lineWidth = 3 / k;
        ctx.strokeStyle = surface;
        ctx.strokeText(label, n.x ?? 0, ly);
        ctx.fillStyle = cssColor(root, n.kind === "entity" ? "var(--fg)" : "var(--text-muted)");
        ctx.fillText(label, n.x ?? 0, ly);
      }
      ctx.globalAlpha = 1;
      for (const n of nodes) if (n.x !== undefined && n.y !== undefined) known.set(n.id, { x: n.x, y: n.y });
    };
    redraw.current = draw;

    const spread = Math.min(size.w, size.h) / Math.sqrt(Math.max(4, nodes.length));
    const s = forceSimulation(nodes)
      .force("link", forceLink<Node, Edge>(edges).id((d) => d.id).distance(Math.max(70, spread * 0.8)).strength(0.5))
      .force("charge", forceManyBody().strength(-Math.max(220, spread * 3.5)))
      .force("center", forceCenter(size.w / 2, size.h / 2))
      .force("collide", forceCollide<Node>((n) => radius(n) + 22));
    // A grown map settles gently instead of jumping.
    if (nodes.some((n) => known.has(n.id))) s.alpha(0.4);
    sim.current = s;
    const fitNow = () => {
      if (fitted.current || !nodes.length) return;
      fitted.current = true;
      fitTo(nodes);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      s.stop();
      s.tick(300);
      fitNow();
      draw();
    } else {
      s.on("tick", draw);
      s.on("end", fitNow);
    }
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      s.stop();
      sim.current = null;
      theme.disconnect();
    };
  }, [graph, size]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  }, []);

  function zoomAt(sx: number, sy: number, factor: number) {
    const v = view.current;
    const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
    view.current = { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k };
    redraw.current();
  }

  function fitTo(nodes: Node[]) {
    const c = canvas.current;
    const w = c?.clientWidth ?? 0, h = c?.clientHeight ?? 0;
    if (!nodes.length || !w || !h) return;
    const xs = nodes.map((n) => n.x ?? 0), ys = nodes.map((n) => n.y ?? 0);
    const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40;
    const minY = Math.min(...ys) - 40, maxY = Math.max(...ys) + 50;
    const k = Math.min(MAX_K, Math.max(MIN_K, Math.min(w / (maxX - minX), h / (maxY - minY), 1.5)));
    view.current = { k, x: w / 2 - ((minX + maxX) / 2) * k, y: h / 2 - ((minY + maxY) / 2) * k };
    redraw.current();
  }

  const local = (cx: number, cy: number) => {
    const rect = canvas.current?.getBoundingClientRect();
    return { sx: cx - (rect?.left ?? 0), sy: cy - (rect?.top ?? 0) };
  };
  const hitTest = (cx: number, cy: number): Node | null => {
    const { sx, sy } = local(cx, cy);
    const { k, x, y } = view.current;
    const wx = (sx - x) / k, wy = (sy - y) / k;
    let best: Node | null = null;
    let bestD = Infinity;
    for (const n of nodesRef.current) {
      const d = Math.hypot((n.x ?? 0) - wx, (n.y ?? 0) - wy);
      if (d < radius(n) + 8 / k && d < bestD) { best = n; bestD = d; }
    }
    return best;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const hit = hitTest(e.clientX, e.clientY);
    gesture.current = { kind: hit ? "node" : "pan", node: hit ?? undefined, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    if (!hit) setGrabbing(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g) {
      e.currentTarget.style.cursor = hitTest(e.clientX, e.clientY) ? "pointer" : "grab";
      return;
    }
    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < DRAG_PX) return;
    g.moved = true;
    if (g.kind === "pan") {
      view.current = { ...view.current, x: view.current.x + e.clientX - g.lastX, y: view.current.y + e.clientY - g.lastY };
      redraw.current();
    } else if (g.node) {
      const { sx, sy } = local(e.clientX, e.clientY);
      const { k, x, y } = view.current;
      g.node.fx = (sx - x) / k;
      g.node.fy = (sy - y) / k;
      sim.current?.alphaTarget(0.25).restart();
    }
    g.lastX = e.clientX;
    g.lastY = e.clientY;
  };
  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    setGrabbing(false);
    if (g?.kind === "node" && g.node) {
      if (!g.moved) onPick(g.node);
      g.node.fx = null;
      g.node.fy = null;
      sim.current?.alphaTarget(0);
    }
  };

  const tool = "grid size-9 place-items-center rounded-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg";
  return (
    <div ref={wrap} className="relative h-[min(68dvh,42rem)] min-h-80 overflow-hidden rounded-[var(--radius-md)] border border-border bg-surface"
      style={{ backgroundImage: "radial-gradient(var(--color-border) 1px, transparent 1px)", backgroundSize: "22px 22px" }}>
      <canvas ref={canvas} style={{ width: size.w, height: size.h }}
        className={cn("block touch-none select-none", grabbing ? "cursor-grabbing" : "cursor-grab")}
        role="img"
        aria-label={t("Memory map of {n} pages and {links} links. The list view shows the same pages.", { n: graph.nodes.length, links: graph.edges.length })}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
      <div className="absolute right-3 bottom-3 flex flex-col overflow-hidden rounded-[var(--radius-md)] border border-border bg-surface/95 shadow-[var(--shadow-soft)] backdrop-blur">
        <button type="button" className={tool} aria-label={t("Zoom in")} title={t("Zoom in")} onClick={() => zoomAt(size.w / 2, size.h / 2, 1.3)}><PlusIcon size={16} /></button>
        <button type="button" className={tool} aria-label={t("Zoom out")} title={t("Zoom out")} onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.3)}><MinusIcon size={16} /></button>
        <button type="button" className={cn(tool, "border-t border-border")} aria-label={t("Fit everything")} title={t("Fit everything")} onClick={() => fitTo(nodesRef.current)}><CornersOutIcon size={16} /></button>
      </div>
    </div>
  );
}

function MapList({ graph, selected, onPick }: { graph: MemoryMap; selected: string | null; onPick: (n: MapNode) => void }) {
  const t = useT();
  const rows = [...graph.nodes].sort((a, b) => Number(b.kind === "entity") - Number(a.kind === "entity") || b.degree - a.degree || a.title.localeCompare(b.title));
  return (
    <ul aria-label={t("Pages on the map")} className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border overflow-hidden rounded-[var(--radius-md)] border border-border bg-surface">
      {rows.map((n) => (
        <li key={n.id}>
          <button type="button" onClick={() => onPick(n)} aria-current={n.id === selected || undefined}
            className={cn("flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left hover:bg-surface-2", n.id === selected && "bg-surface-2")}>
            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: MAP_KIND[n.kind]?.color }} />
            <span className="grid min-w-0 flex-1">
              <span className={cn("truncate text-[14px]", n.kind === "entity" && "font-medium")}>{n.title}</span>
              <span className="truncate text-[12px] text-muted">{t(MAP_KIND[n.kind]?.label ?? "Page")} · {n.degree === 1 ? t("1 link") : t("{n} links", { n: n.degree })}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MapTab({ onOpenPage }: { onOpenPage: (path: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const phone = useIsPhone();
  const [mode, setMode] = useState<"map" | "list">("map");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [limit, setLimit] = useState(MAP_LIMIT);
  // Neighbourhoods opened by clicking, for this search and size only.
  const [grown, setGrown] = useState<{ key: string; maps: MemoryMap[]; paths: string[] }>({ key: "", maps: [], paths: [] });
  const [selected, setSelected] = useState<string | null>(null);
  const key = `${dq}|${limit}`;

  useEffect(() => {
    const id = window.setTimeout(() => setDq(q.trim()), 300);
    return () => window.clearTimeout(id);
  }, [q]);

  const base = useQuery(memoryMapQuery(dq, limit));
  const extra = grown.key === key ? grown : NOTHING_GROWN;
  const graph = useMemo(() => (base.data ? mergeMaps(base.data, extra.maps) : null), [base.data, extra.maps]);
  const byId = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);

  const expand = async (path: string) => {
    if (extra.paths.includes(path)) return;
    try {
      const m = await qc.fetchQuery(mapAroundQuery(path));
      setGrown((g) => {
        const cur = g.key === key ? g : { key, maps: [], paths: [] };
        return { key, maps: [...cur.maps, m], paths: [...cur.paths, path] };
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const pick = (n: MapNode) => {
    setSelected(n.id);
    if (n.more > 0) void expand(n.id);
  };
  const legend = useMemo(() => {
    const counts = new Map<MapNode["kind"], number>();
    for (const n of graph?.nodes ?? []) counts.set(n.kind, (counts.get(n.kind) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => Number(b[0] === "entity") - Number(a[0] === "entity") || b[1] - a[1]);
  }, [graph]);

  const view = phone ? "list" : mode;
  const sel = selected ? byId.get(selected) : undefined;
  const panel = selected ? (
    <EntityPanel key={selected} path={selected} more={sel?.more ?? 0} onOpenPage={onOpenPage}
      onSelect={(p) => { setSelected(p); const n = byId.get(p); if (n?.more) void expand(p); }}
      onExpand={sel ? () => void expand(sel.id) : undefined} />
  ) : null;

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder={t("Find a company, person or page")} label={t("Search the memory map")} className="max-w-md" />
        {!phone ? (
          <Segmented<"map" | "list"> size="sm" label={t("Show as")} value={mode} onChange={setMode}
            options={[{ value: "map", label: t("Map") }, { value: "list", label: t("List") }]} />
        ) : null}
      </div>
      {base.isLoading ? <Skeleton className="h-[min(64dvh,40rem)] min-h-80 rounded-[var(--radius-md)]" />
        : base.error || !graph ? <p role="alert" className="text-danger">{errorMessage(base.error)}</p>
        : !graph.nodes.length ? (
          dq ? <EmptyState icon={GraphIcon} title={t("Nothing matches")} body={t("No entity page or page linked with one has those words.")} />
            : <EmptyState icon={GraphIcon} title={t("No entity pages yet")} body={t("The nightly dream writes a page for each company, person or site the facts keep naming. They show here with every page that names them.")} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <ul aria-label={t("Legend")} className="flex flex-wrap gap-1.5">
                {legend.map(([kind, n]) => (
                  <li key={kind} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[12px] text-muted">
                    <span aria-hidden className="size-2.5 rounded-full" style={{ background: MAP_KIND[kind]?.color }} />
                    {t(MAP_KIND[kind]?.label ?? "Page")} <span className="font-medium text-fg tabular">{n}</span>
                  </li>
                ))}
              </ul>
              <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                {t("Showing {n} of {total} pages", { n: graph.nodes.length, total: graph.total })}
                {graph.truncated && limit < MAX_LIMIT ? (
                  <Button size="sm" variant="ghost" className="max-sm:h-9" onClick={() => setLimit((l) => Math.min(MAX_LIMIT, l + MAP_LIMIT))}>{t("Show more")}</Button>
                ) : null}
              </p>
            </div>
            {view === "map" ? (
              <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="grid min-w-0 gap-1.5">
                  <MapCanvas graph={graph} selected={selected} onPick={pick} />
                  <p className="text-[12px] text-muted">{t("Click a dot for what is true about it; a dot with a ring has more links and grows when clicked. Dashed lines are links the brain found itself.")}</p>
                </div>
                <aside aria-label={t("Selected page")} className="min-w-0 rounded-[var(--radius-md)] border border-border bg-surface p-4">
                  {panel ? (
                    <div className="grid gap-3">
                      <h2 className="text-[15px] font-semibold break-words">{sel?.title ?? selected}</h2>
                      {panel}
                    </div>
                  ) : <p className="text-[13px] text-muted">{t("Click a dot to see what the office knows about it.")}</p>}
                </aside>
              </div>
            ) : (
              <>
                <MapList graph={graph} selected={selected} onPick={pick} />
                <SideSheet open={!!selected} onOpenChange={(o) => { if (!o) setSelected(null); }} size="sm"
                  title={sel?.title ?? selected ?? ""} description={sel ? t(MAP_KIND[sel.kind]?.label ?? "Page") : undefined}>
                  {panel}
                </SideSheet>
              </>
            )}
          </>
        )}
      <span className="sr-only" aria-live="polite">{extra.paths.length && graph ? t("{n} pages on the map", { n: graph.nodes.length }) : ""}</span>
    </div>
  );
}
