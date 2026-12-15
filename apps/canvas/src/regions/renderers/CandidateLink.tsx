import { createContext, useContext, useState, type ReactNode } from "react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import type { Page } from "../document";
import type { TradePoint } from "../candidateTradeSpace";

type LinkedPoint = Pick<TradePoint, "label" | "id" | "trial"> & {
  status: TradePoint["status"] | "passed";
};
export type CandidateLinkState = {
  page: Page;
  points: LinkedPoint[];
  selected?: string;
  scopeName?: string;
  select: (id: string) => void;
  hover: (id?: string) => void;
};
export const CandidateLink = createContext<CandidateLinkState | undefined>(
  undefined,
);
export const useCandidateLink = () => useContext(CandidateLink);

type Investigate = ReturnType<typeof useCandidateShelf>["investigate"];
const Investigation = createContext<Investigate | undefined>(undefined);
export const useCandidateInvestigation = () => useContext(Investigation);

// Keep transient cross-highlighting local to linked charts. Hovering must
// neither refresh the entire worksheet nor change the assistant's selection.
export function CandidateLinks({
  link,
  investigate,
  children,
}: {
  investigate?: Investigate;
  link?: Omit<CandidateLinkState, "hover">;
  children: ReactNode;
}) {
  const [hovered, setHover] = useState<{ points: LinkedPoint[]; id: string }>();
  const hover = (id?: string) =>
    setHover(link && id ? { points: link.points, id } : undefined);
  return (
    <Investigation.Provider value={investigate}>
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
    </Investigation.Provider>
  );
}
