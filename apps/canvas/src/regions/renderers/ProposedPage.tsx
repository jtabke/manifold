import { createContext } from "react";
import type { Page } from "../document";

// Read-only comparison. Canvas commands and controls still target the accepted page.
export const ProposedPage = createContext<Page | undefined>(undefined);
export const ProposedCaption = createContext("Proposed");
