/**
 * P154: what the Library's full-screen frame (views/OfficeLibrary.tsx) offers the tabs inside it: a place in its top
 * bar where a tab may put its own control (Files puts its company picker there), and the side toggle's home.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const FrameSlotContext = createContext<HTMLElement | null>(null);

/** Draw `children` in the frame's top bar; outside the frame, in place. */
export function InTopBar({ children }: { children: ReactNode }) {
  const slot = useContext(FrameSlotContext);
  return slot ? createPortal(children, slot) : <>{children}</>;
}

export const useInFrame = () => !!useContext(FrameSlotContext);
