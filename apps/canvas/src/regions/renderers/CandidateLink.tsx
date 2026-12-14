import { createContext, useContext, useState, type ReactNode } from "react";
import type { Page } from "../document";
import type { TradePoint } from "../candidateTradeSpace";

export type CandidateLinkState = {
  page: Page;
  points: TradePoint[];
  selected?: string;
  select: (id: string) => void;
  hover: (id?: string) => void;
};
export const CandidateLink = createContext<CandidateLinkState | undefined>(
  undefined,
);
export const useCandidateLink = () => useContext(CandidateLink);

// Keep transient cross-highlighting local to linked charts. Hovering must
// neither refresh the entire worksheet nor change the assistant's selection.
export function CandidateLinks({
  link,
  children,
}: {
  link?: Omit<CandidateLinkState, "hover">;
  children: ReactNode;
}) {
  const [hovered, setHover] = useState<{ points: TradePoint[]; id: string }>();
  const hover = (id?: string) =>
    setHover(link && id ? { points: link.points, id } : undefined);
  return (
    <CandidateLink.Provider
      value={
        link && {
          ...link,
          hover,
          selected:
            hovered?.points === link.points ? hovered.id : link.selected,
        }
      }
    >
      {children}
    </CandidateLink.Provider>
  );
}
