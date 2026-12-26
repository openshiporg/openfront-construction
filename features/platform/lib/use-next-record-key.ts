'use client';

import { useState } from "react";

import type { CommandState } from "@/features/platform/projects/action-state";

/** Form key for adding records one after another: each saved record starts a blank form, and the key
 * then holds, so a refusal keeps the draft typed since the last save. */
export function useNextRecordKey(state: CommandState): string {
  const [key, setKey] = useState("form");
  if (state.status === "success" && state.itemId && state.itemId !== key) setKey(state.itemId);
  return key;
}
