/** P177n: the proposed Systems design of Prima at the office's /prima-new (components/prima-new-host.tsx).
 * Kept apart from the current Prima's store (lib/prima-embed.ts): its own frame, loaded only once the person
 * has opened /prima-new, and kept loaded while they move around the office like the current one. */
import { create } from "zustand";

interface PrimaNewState {
  /** /prima-new has been opened and the person may open Prima: its frame is loaded. */
  mounted: boolean;
  setMounted: (mounted: boolean) => void;
}

export const usePrimaNew = create<PrimaNewState>((set) => ({
  mounted: false,
  setMounted: (mounted) => set({ mounted }),
}));

export const PRIMA_NEW_PATH = "/prima-new";
