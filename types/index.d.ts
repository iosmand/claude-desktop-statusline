export type Quota = { kind: string; percentUsed: number; resetsAt?: string }
export type Ctx = { tokens: number; window: number }
export type Snap = { limits: Quota[]; usd: number | null; ctx: Ctx | null }

export type Step = { at: number; model: string; turn: string; idx: number; agent: string; out: number; secs: number; tps: number; ttft: number | null; usd: number | null; dUsd: number | null }

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { snap: Snap | null; tps: number | null; ttft: number | null; log: Shaped<Step[]> }
  }
}
