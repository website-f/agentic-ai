/** P177n: /prima-new, the proposed Systems design of Prima (components/prima-new-host.tsx draws it).
 * The same sign-in and linking as /prima: a person who may open Prima sees it at once; anyone else
 * gets /prima's own setup page (link your Microsoft account, the owner links people). */
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { api } from "@/lib/api";
import { usePrima } from "@/lib/prima-embed";
import { usePrimaNew } from "@/lib/prima-new";
import { PrimaPage } from "@/pages/prima";

export function PrimaNewPage() {
  // The same status call (and cache key) as /prima's page.
  const status = useQuery({ queryKey: ["prima", "status"], queryFn: () => api<{ linked: boolean }>("/api/prima/status"), staleTime: 30_000 });
  const opened = usePrima((s) => s.mounted);
  const mounted = usePrimaNew((s) => s.mounted);
  const setMounted = usePrimaNew((s) => s.setMounted);
  const open = mounted || opened || !!status.data?.linked;
  useEffect(() => {
    if (open) setMounted(true);
  }, [open, setMounted]);
  if (open) return null;
  return <PrimaPage />;
}
