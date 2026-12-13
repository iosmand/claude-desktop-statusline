import { atom, read, update } from 'claude-code'
import type { Register, SessionUsage, Timer } from 'claude-code'
import type { Snap, Step } from '../types'

const snap = atom({ plugin: 'usage-band', key: 'snap' } as const, null)
const tps = atom({ plugin: 'usage-band', key: 'tps' } as const, null)
const ttft = atom({ plugin: 'usage-band', key: 'ttft' } as const, null)

const log = atom({ plugin: 'usage-band', key: 'log' } as const, [] as Step[], { shape: 'log-1' })
const PANE = 'usage-log'

const clock = (ms: number): string => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const left = (iso: string | undefined, now: number): [string, string] => {
  if (!iso || !Number.isFinite(now)) return ['', '']
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ['', '']
  const s = Math.max(0, Math.round((ts - now) / 1000))
  if (s >= 86400) {
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    return [`${d}d`, h > 0 ? ` ${h}h` : '']
  }
  if (s >= 3600) {
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    return [`${h}h`, m > 0 ? ` ${m}m` : '']
  }
  if (s >= 60) return [`${Math.floor(s / 60)}m`, '']
  return [s > 0 ? '<1m' : '0m', '']
}

const human = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`)

const label = (kind: string): string =>
  kind === 'five_hour' ? '5h' : kind === 'seven_day' ? '7d' : kind

type BarColor = '#3FA55B' | '#E0B22E' | '#EF8A2B' | '#E24B4A'
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

const color = (p: number): BarColor => {
  if (!Number.isFinite(p)) return '#3FA55B'
  const r = Math.round(p)
  return r < 50 ? '#3FA55B' : r < 70 ? '#E0B22E' : r < 85 ? '#EF8A2B' : '#E24B4A'
}

const pctOf = (p: number): string => `${Math.max(p > 0 ? 3 : 0, Math.min(100, Math.round(p)))}%`

export const register: Register = on => {
  const steps: { end: number; out: number; dur: number; first: number }[] = []
  let tick: Timer | null = null
  let sessionGen = 0
  let snapSeq = 0
  let latestSnap: { gen: number; seq: number; value: Snap } | null = null
  let cachedWindow: { contextWindow: number; rawMaxTokens: number } | null = null
  let baseUsd: number | null = null

  type UsageLike = Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>

  const cacheWindow = (gen: number, u: SessionUsage, allowFallback = false): void => {
    if (gen !== sessionGen) return
    const raw = u.context.breakdown?.rawMaxTokens
    if (raw !== undefined && Number.isFinite(raw) && raw > 0) {
      cachedWindow = { contextWindow: u.context.window, rawMaxTokens: raw }
    } else if (allowFallback && Number.isFinite(u.context.window) && u.context.window > 0) {
      cachedWindow = { contextWindow: u.context.window, rawMaxTokens: u.context.window }
    }
  }

  const toSnap = (u: UsageLike, fallbackWin?: number): Snap => {
    const raw = u.context.breakdown?.rawMaxTokens
    const win =
      raw !== undefined && Number.isFinite(raw) && raw > 0
        ? raw
        : fallbackWin !== undefined && Number.isFinite(fallbackWin) && fallbackWin > 0
          ? fallbackWin
          : u.context.window
    return {
      limits: u.rateLimits.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt })),
      usd: u.cost ? u.cost.usd : null,
      ctx: u.context.tokens === undefined ? null : { tokens: u.context.tokens, window: win },
    }
  }

  const pruneSteps = (now: number): boolean => {
    const cut = now - 600000
    let write = 0
    for (let i = 0; i < steps.length; i++) {
      if (steps[i]!.end >= cut) steps[write++] = steps[i]!
    }
    const removed = write < steps.length
    steps.length = write
    return removed
  }

  const calcTps = (): number | null => {
    const out = steps.reduce((x, y) => x + y.out, 0)
    const dur = steps.reduce((x, y) => x + y.dur, 0)
    return dur > 0 ? Math.round((out / (dur / 1000)) * 10) / 10 : null
  }

  const calcTtft = (): number | null => {
    const firsts = steps.filter(x => x.first >= 0)
    return firsts.length > 0
      ? Math.round((firsts.reduce((x, y) => x + y.first, 0) / firsts.length / 1000) * 10) / 10
      : null
  }

  const recordSnap = (gen: number, seq: number, u: UsageLike, fallbackWin?: number): boolean => {
    if (gen !== sessionGen) return false
    if (latestSnap !== null && latestSnap.gen === gen && seq < latestSnap.seq) return false
    latestSnap = { gen, seq, value: toSnap(u, fallbackWin) }
    return true
  }

  const latestSnapUpdater = (prev: Snap | null): Snap | null =>
    latestSnap !== null && latestSnap.gen === sessionGen ? latestSnap.value : prev

  on('session.start', async ($, e, next) => {
    try {
      tick?.cancel()
    } catch {}
    tick = null
    try {
      tick = $.clock.every(60000, () => {
        if (steps.length === 0) {
          try {
            $.ui.invalidate('ui.render')
          } catch {}
          return
        }
        void (async () => {
          try {
            const gen = sessionGen
            const now = await $.clock.now()
            if (gen === sessionGen && pruneSteps(now)) {
              await Promise.allSettled([
                update($, tps, prev => (gen === sessionGen ? calcTps() : prev)),
                update($, ttft, prev => (gen === sessionGen ? calcTtft() : prev)),
              ])
            }
          } catch {}
          try {
            $.ui.invalidate('ui.render')
          } catch {}
        })()
      })
    } catch {}
    try {
      await $.command.register({ name: 'usage-log', description: 'Open the usage log pane (cost, t/s, ttft per step)' })
    } catch {}
    try {
      const gen = sessionGen
      const seq = ++snapSeq
      const u = await $.session.usage({ breakdown: 'summary' })
      if (gen === sessionGen) {
        cacheWindow(gen, u)
        if (baseUsd === null && u.cost) baseUsd = u.cost.usd
        if (recordSnap(gen, seq, u)) await update($, snap, latestSnapUpdater)
      }
    } catch {}
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    try {
      const gen = sessionGen
      const seq = ++snapSeq
      const hasCachedWin = cachedWindow !== null && cachedWindow.contextWindow === e.context.window
      if (e.context.tokens === undefined || hasCachedWin) {
        if (recordSnap(gen, seq, e, hasCachedWin ? cachedWindow!.rawMaxTokens : undefined)) {
          await update($, snap, latestSnapUpdater)
        }
      } else {
        let u: SessionUsage | null = null
        try {
          u = await $.session.usage({ breakdown: 'summary' })
        } catch {}
        if (gen === sessionGen) {
          if (u !== null) {
            cacheWindow(gen, u, true)
            if (recordSnap(gen, seq, u)) await update($, snap, latestSnapUpdater)
          } else if (recordSnap(gen, seq, e)) {
            await update($, snap, latestSnapUpdater)
          }
        }
      }
    } catch {}
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    const endGen = ++sessionGen
    snapSeq = 0
    latestSnap = null
    cachedWindow = null
    steps.length = 0
    baseUsd = e.reason === 'clear' ? 0 : null
    if (e.reason === 'clear' || e.reason === 'resume') {
      await Promise.allSettled([
        update($, snap, prev => (sessionGen === endGen ? (latestSnap?.gen === endGen ? latestSnap.value : null) : prev)),
        update($, tps, prev => (sessionGen === endGen && steps.length === 0 ? null : prev)),
        update($, ttft, prev => (sessionGen === endGen && steps.length === 0 ? null : prev)),
        update($, log, prev => (sessionGen === endGen && steps.length === 0 ? [] : prev)),
      ])
    } else {
      try {
        tick?.cancel()
      } catch {}
      tick = null
    }
    return next(e)
  })

  on('command.run', { command: 'usage-log' }, async $ => {
    try {
      const opened = await $.ui.open({ id: PANE, title: 'Usage log' })
      if (!opened.isPlaced) {
        return {
          text: opened.reason
            ? `Usage log pane not placed: ${opened.reason}`
            : 'Usage log pane not placed on this surface.',
          isTextDisplayOnly: true,
        }
      }
      return { text: 'Usage log pane opened.', isTextDisplayOnly: true }
    } catch {
      return { text: 'Could not open usage log pane.', isTextDisplayOnly: true }
    }
  })

  on('turn.step', async function* ($, e, next) {
    const gen = sessionGen
    let t0: number | null = null
    try {
      t0 = await $.clock.now()
    } catch {}
    const stream = next(e)
    let tFirst: number | null = null
    for await (const chunk of stream) {
      yield chunk
      if (tFirst === null && t0 !== null && chunk.kind !== 'engine' && chunk.kind !== 'stop') {
        try {
          tFirst = await $.clock.now()
        } catch {}
      }
    }
    const r = await stream.result
    try {
      const t1 = await $.clock.now()
      if (gen === sessionGen && t0 !== null && r.usage && r.usage.output_tokens > 0 && t1 > t0) {
        const firstMs = tFirst !== null ? Math.max(0, tFirst - t0) : -1
        steps.push({ end: t1, out: r.usage.output_tokens, dur: t1 - t0, first: firstMs })
        pruneSteps(t1)

        await Promise.allSettled([
          update($, tps, prev => (gen === sessionGen ? calcTps() : prev)),
          update($, ttft, prev => (gen === sessionGen ? calcTtft() : prev)),
        ])
        if (gen !== sessionGen) return r

        const first = firstMs >= 0 ? firstMs / 1000 : null
        let usd: number | null = null
        let u: SessionUsage | null = null
        const seq = ++snapSeq
        try {
          u = await $.session.usage({ breakdown: 'summary' })
        } catch {}
        if (gen !== sessionGen) return r
        if (u !== null) {
          cacheWindow(gen, u)
          usd = u.cost ? u.cost.usd : null
          if (recordSnap(gen, seq, u)) {
            try {
              await update($, snap, latestSnapUpdater)
            } catch {}
          }
        }

        if (gen !== sessionGen) return r
        const secs = (t1 - t0) / 1000
        const stepOut = r.usage.output_tokens
        const stepModel = String(r.usage.model || e.model).replace(/^claude-/, '')
        try {
          await update($, log, list => {
            if (gen !== sessionGen) return list
            let prevUsd = baseUsd
            for (let i = list.length - 1; i >= 0; i--) {
              if (list[i]!.usd !== null) {
                prevUsd = list[i]!.usd
                break
              }
            }
            const dUsd = usd !== null && prevUsd !== null ? usd - prevUsd : null
            return [
              ...list,
              {
                at: t1,
                model: stepModel,
                turn: String(e.turnId).slice(-4),
                idx: e.index,
                agent: (e as any).agentId ? String((e as any).agentId).slice(0, 4) : '',
                out: stepOut,
                secs: Math.round(secs * 10) / 10,
                tps: Math.round((stepOut / secs) * 10) / 10,
                ttft: first === null ? null : Math.round(first * 10) / 10,
                usd,
                dUsd,
              },
            ].slice(-200)
          })
        } catch {}
      }
    } catch {}
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'desktop' || e.props.hasSurvey) return next(e)
    const s0 = await read($, snap)
    if (s0 === null) return next(e)
    const t0v = await read($, tps)
    const tf0 = await read($, ttft)
    const now = await $.clock.now()
    const s = s0
    const t = t0v
    const tf = tf0
    const ui: any = $.ui.resolve(e)
    const { Box, Text } = ui
    const Svg = ui.Svg

    const quotas = s.limits.filter(r => r.kind === 'five_hour' || r.kind === 'seven_day')
    const cp =
      s.ctx === null ||
      !Number.isFinite(s.ctx.window) ||
      s.ctx.window <= 0 ||
      !Number.isFinite(s.ctx.tokens)
        ? 0
        : Math.max(0, Math.min(100, (s.ctx.tokens / s.ctx.window) * 100))
    const tpsText = t !== null && Number.isFinite(t) ? t.toFixed(1) : '--'
    const hasTtft = tf !== null && Number.isFinite(tf)
    const tfs = hasTtft ? tf.toFixed(1) : '--'
    const costText = s.usd !== null && Number.isFinite(s.usd) ? s.usd.toFixed(2) : ''
    const quotaItems = quotas.map(r => {
      const [hb, hd] = left(r.resetsAt, now)
      return { r, hb, hd }
    })

    type Spec = { bar: number; reset: boolean; tokens: boolean; tps: boolean; ttft: boolean }
    const resetLen = (hb: string, hd: string): number => (hb ? 2 + hb.length + hd.length : 0)
    const est = (sp: Spec): number => {
      // Proportional bold font + gaps: count every child gap and keep a generous safety margin.
      const bar = sp.bar > 0 ? 3 : 0
      const parts: number[] = []
      if (s.ctx !== null) parts.push(3 + 1 + bar + 4 + (sp.tokens ? 1 + human(s.ctx.tokens).length + 1 : 0))
      for (const { hb, hd } of quotaItems) {
        const rLen = resetLen(hb, hd)
        parts.push(2 + 1 + bar + 4 + (sp.reset && rLen > 0 ? 1 + rLen + 2 : 0))
      }
      if (costText) parts.push(2 + costText.length)
      if (sp.tps) parts.push(2 + 1 + tpsText.length + 1 + 3 + 1)
      if (sp.tps && sp.ttft) parts.push(4 + 1 + tfs.length + 3)
      if (parts.length === 0) return 0
      return Math.ceil((parts.reduce((x, y) => x + y, 0) + 2 * (parts.length - 1) + 2) * 0.78)
    }
    const cols = e.props.bodyColumns - 2
    const specs: Spec[] = [
      { bar: 1, reset: true, tokens: true, tps: true, ttft: true },
      { bar: 1, reset: true, tokens: true, tps: true, ttft: false },
      { bar: 1, reset: true, tokens: false, tps: true, ttft: false },
      { bar: 1, reset: false, tokens: false, tps: true, ttft: false },
      { bar: 0, reset: false, tokens: false, tps: true, ttft: false },
      { bar: 0, reset: false, tokens: false, tps: false, ttft: false },
    ]
    const sp: Spec = specs.find(x => est(x) <= cols) ?? specs[specs.length - 1]!

    const vbar = (id: string, pct: number, c: BarColor) => {
      if (sp.bar === 0 || !Svg) return null
      const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0
      const u = clamped / 100
      const fh = clamped > 0 ? Math.max(3, 16 * u) : 0
      const y = (16 - fh).toFixed(2)
      const h = fh.toFixed(2)
      const safeColor = HEX_COLOR_RE.test(c) ? c : '#3FA55B'
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '') || 'bar'
      const clipId = `vbar-${safeId}`
      const src =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 6 16">' +
        `<defs><clipPath id="${clipId}"><rect width="6" height="16" rx="3"/></clipPath></defs>` +
        '<rect width="6" height="16" rx="3" fill="#8a8a85" fill-opacity="0.3"/>' +
        `<rect x="0" y="${y}" width="6" height="${h}" fill="${safeColor}" clip-path="url(#${clipId})"/>` +
        '</svg>'
      return <Svg source={src} alt={`${Math.round(clamped)}% used`} width={6} height={16} />
    }

    const cards: any[] = []
    if (s.ctx !== null) {
      const cpRound = Math.round(cp)
      const cc = color(cpRound)
      cards.push(
        <Box key="ctx" gap={1} alignItems="center" flexGrow={1} flexShrink={0}>
          <Text weight="bold" color="subtle">ctx</Text>
          {vbar('ctx', cp, cc)}
          <Text weight="bold" color={cc} tabular>{cpRound}%</Text>
          {sp.tokens ? <Text dimColor size="footnote">{human(s.ctx.tokens)}</Text> : null}
        </Box>,
      )
    }
    for (const { r, hb, hd } of quotaItems) {
      const rp = Number.isFinite(r.percentUsed) ? Math.max(0, r.percentUsed) : 0
      const rpRound = Math.round(rp)
      const c = color(rpRound)
      cards.push(
        <Box key={r.kind} gap={1} alignItems="center" flexGrow={1} flexShrink={0}>
          <Text weight="bold" color="subtle">{label(r.kind)}</Text>
          {vbar(r.kind, rp, c)}
          <Text weight="bold" color={c} tabular>{rpRound}%</Text>
          {sp.reset && hb ? (
            <Text size="footnote">
              <Text dimColor>{'\u21BB'} </Text>
              <Text weight="bold">{hb}</Text>
              {hd ? <Text dimColor>{hd}</Text> : null}
            </Text>
          ) : null}
        </Box>,
      )
    }
    if (costText) {
      const [costWhole = '', costFrac = ''] = costText.split('.')
      cards.push(
        <Box key="usd" gap={1} alignItems="center" flexShrink={0}>
          <Text tabular>
            <Text weight="bold">${costWhole}</Text>
            <Text dimColor>.{costFrac}</Text>
          </Text>
        </Box>,
      )
    }
    if (sp.tps) {
      const gauge =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#9a9a94" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 12.5a6.5 6.5 0 1 1 11 0"/><path d="M8 9.5l3-3.5"/></svg>'
      cards.push(
        <Box key="tps" gap={1} alignItems="center" flexShrink={0}>
          {Svg ? <Svg source={gauge} alt="speed" width={14} height={14} /> : <Text dimColor>{'\u25D4'}</Text>}
          <Text weight="bold" tabular>{tpsText}</Text>
          <Text dimColor size="footnote">t/s</Text>
        </Box>,
      )
      if (sp.ttft) {
        const [tfWhole = '--', tfFrac = ''] = tfs.split('.')
        cards.push(
          <Box key="ttft" gap={1} alignItems="center" flexShrink={0}>
            <Text weight="bold" color="subtle">ttft</Text>
            <Text tabular>
              <Text weight="bold">{tfWhole}</Text>
              {hasTtft ? <Text dimColor>.{tfFrac}s</Text> : null}
            </Text>
          </Box>,
        )
      }
    }

    if (cards.length === 0) return next(e)

    return (
      <Box gap={2} paddingX={1} alignItems="center" width="100%">
        {cards}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, log)
    const sum = list.reduce((x, y) => x + (y.dUsd !== null && Number.isFinite(y.dUsd) ? y.dUsd : 0), 0)
    const stepLabel = `${list.length} ${list.length === 1 ? 'step' : 'steps'}`

    if (e.props.placement === 'widget') {
      const latest = list[list.length - 1]
      return (
        <Box flexDirection="column">
          <Text size="footnote" tabular wrap="truncate-end">
            <Text weight="bold">{stepLabel}</Text>
            <Text dimColor>{` \u00B7 \u0394$${sum.toFixed(3)}`}</Text>
          </Text>
          {latest ? (
            <Text size="footnote" tabular wrap="truncate-end">
              <Text weight="bold">{latest.tps.toFixed(1)}</Text>
              <Text dimColor>{` t/s \u00B7 ttft ${latest.ttft === null ? '--' : `${latest.ttft.toFixed(1)}s`}`}</Text>
            </Text>
          ) : (
            <Text dimColor size="footnote" wrap="truncate-end">No steps yet.</Text>
          )}
        </Box>
      )
    }

    const seen = new Map<string, number>()
    const rows = list
      .map(r => {
        const base = `${r.at}-${r.turn}-${r.idx}-${r.agent}`
        const n = seen.get(base) ?? 0
        seen.set(base, n + 1)
        return { r, key: n === 0 ? base : `${base}-${n}` }
      })
      .reverse()
    const fit = (s: string, w: number): string =>
      s.length > w ? `${s.slice(0, Math.max(0, w - 1))}\u2026` : s.padEnd(w)
    const header = `${fit('time', 9)} ${fit('model', 14)} ${fit('out', 6)} ${fit('t/s', 7)} ${fit('ttft', 6)} ${fit('$ total', 8)} ${fit('\u0394$', 8)}`
    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor size="footnote">
          {`${stepLabel} logged \u00B7 \u0394$ sum ${sum.toFixed(3)} \u00B7 newest first`}
        </Text>
        <Box flexDirection="column" overflowX="scroll">
          <Text dimColor mono>{header}</Text>
          {list.length === 0 ? (
            <Text dimColor>No steps yet.</Text>
          ) : (
            rows.map(({ r, key }) => {
              const time = fit(clock(r.at), 9)
              const model = fit(r.model + (r.agent ? ` \u00B7${r.agent}` : ''), 14)
              const dimModel = r.model.toLowerCase().includes('haiku') || Boolean(r.agent)
              const out = fit(String(r.out), 6)
              const speed = fit(r.tps.toFixed(1), 7)
              const ttftText = fit(r.ttft === null ? '--' : `${r.ttft.toFixed(1)}s`, 6)
              const usdText = fit(r.usd === null ? '--' : r.usd.toFixed(3), 8)
              const dUsdText = fit(r.dUsd === null ? '--' : `${r.dUsd >= 0 ? '+' : ''}${r.dUsd.toFixed(3)}`, 8)
              return (
                <Box key={key}>
                  {dimModel ? (
                    <Text mono>
                      {`${time} `}
                      <Text dimColor>{model}</Text>
                      {` ${out} `}
                      <Text weight="bold">{speed}</Text>
                      {` ${ttftText} ${usdText} `}
                      <Text dimColor>{dUsdText}</Text>
                    </Text>
                  ) : (
                    <Text mono>
                      {`${time} ${model} ${out} `}
                      <Text weight="bold">{speed}</Text>
                      {` ${ttftText} ${usdText} `}
                      <Text dimColor>{dUsdText}</Text>
                    </Text>
                  )}
                </Box>
              )
            })
          )}
        </Box>
      </Box>
    )
  })
}
