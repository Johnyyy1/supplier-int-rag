"use client";
import { useMemo } from "react";
import { useDemoState } from "@/lib/demo/store";
import { getRecords } from "@/lib/records";
export function useRecords() {
  const state = useDemoState();
  return useMemo(() => getRecords(state), [state]);
}
