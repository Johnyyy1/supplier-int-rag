import type { Supplier } from "../../domain/types";
import { WORKSPACE_ID } from "./builders.ts";

/** All suppliers are fictional; prices and terms describe no real company. */
export const suppliers = {
  severka: { id: "severka", workspaceId: WORKSPACE_ID, name: "Severka Elektro s.r.o.", shortName: "Severka" },
  voltana: { id: "voltana", workspaceId: WORKSPACE_ID, name: "Voltana CZ a.s.", shortName: "Voltana" },
  kabelmont: { id: "kabelmont", workspaceId: WORKSPACE_ID, name: "Kabelmont Distribuce s.r.o.", shortName: "Kabelmont" },
  instaro: { id: "instaro", workspaceId: WORKSPACE_ID, name: "Instaro Brno s.r.o.", shortName: "Instaro" },
  elvarna: { id: "elvarna", workspaceId: WORKSPACE_ID, name: "Elvarna Vysočina s.r.o.", shortName: "Elvarna" },
} satisfies Record<string, Supplier>;
