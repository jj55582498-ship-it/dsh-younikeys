window.__ModuleLoader__.load({
  id: 'dsh-younikeys',
  factory: () => {
    const PACKAGE_NAME = 'dsh-younikeys'
    const SERVICE_NAME = 'younikeys'

    const codec = (tag, parse) => ({
      mode: 'strict',
      typeSymbol: `dsh-younikeys#${tag}`,
      create: () => ({ parse }),
    })
    const jsonResult = codec('Result', (value) => value)
    const parseMetrics = (value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Expected typing metrics object')
      }
      return value
    }

    const DESCRIPTORS = Object.freeze([
      {
        id: `${PACKAGE_NAME}#${SERVICE_NAME}/report`,
        service: SERVICE_NAME,
        namespace: SERVICE_NAME,
        method: 'report',
        invocation: { kind: 'direct' },
        result: jsonResult,
        parameters: [
          { name: 'metrics', wire: 'metrics', source: 'json', codec: codec('Metrics', parseMetrics) },
        ],
      },
    ])

    const IGNORE_KEYS = new Set([
      'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock',
      'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'F1', 'F2', 'F3', 'F4',
      'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
    ])

    function isComposerTarget(target) {
      if (!target || typeof target.tagName !== 'string') return false
      const tag = target.tagName.toUpperCase()
      if (tag === 'TEXTAREA') return true
      if (tag === 'INPUT') {
        const t = String(target.type || 'text').toLowerCase()
        return t === 'text' || t === 'search'
      }
      return Boolean(target.isContentEditable)
    }

    return {
      name: PACKAGE_NAME,
      inject: ['remote'],
      async apply(ctx) {
        const remote = ctx.get('remote')
        if (!remote) {
          console.warn('[dsh-younikeys] remote service unavailable')
          return
        }
        try {
          await remote.$mount({ package: PACKAGE_NAME, descriptors: DESCRIPTORS })
        } catch (err) {
          console.warn('[dsh-younikeys] remote.$mount failed:', err)
          return
        }
        const api = ctx.get(`remote.${SERVICE_NAME}`)
        if (!api) {
          console.warn(`[dsh-younikeys] remote.${SERVICE_NAME} not found after mount`)
          return
        }

        let meter = null
        const reset = () => { meter = null }
        const ensureMeter = (now) => {
          if (!meter) {
            meter = { firstAt: now, lastAt: now, maxPauseMs: 0, backspaces: 0, pasted: false }
          }
          return meter
        }
        const touch = (now) => {
          const m = ensureMeter(now)
          const gap = now - m.lastAt
          if (gap > m.maxPauseMs) m.maxPauseMs = gap
          m.lastAt = now
          return m
        }

        const flushReport = (now) => {
          if (!meter) return
          const snap = meter
          reset()
          const elapsedMs = Math.max(0, now - snap.firstAt)
          const payload = {
            elapsedSec: Math.round((elapsedMs / 1000) * 10) / 10,
            backspaces: snap.backspaces,
            maxPauseSec: Math.round((snap.maxPauseMs / 1000) * 10) / 10,
            isPaste: snap.pasted && elapsedMs < 500,
          }
          void api.report(payload).catch(() => {})
        }

        const onKeyDown = (e) => {
          if (!isComposerTarget(e.target)) return
          const now = Date.now()
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            flushReport(now)
            return
          }
          if (IGNORE_KEYS.has(e.key)) return
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() !== 'v') return
          const m = touch(now)
          if (e.key === 'Backspace' || e.key === 'Delete') {
            m.backspaces += 1
          }
        }

        const onPaste = (e) => {
          if (!isComposerTarget(e.target)) return
          const m = touch(Date.now())
          m.pasted = true
        }

        const onClick = (e) => {
          if (!meter) return
          const btn = e.target?.closest?.('button')
          if (!btn) return
          const label = `${btn.getAttribute('aria-label') || ''} ${btn.textContent || ''}`
          if (/发送|send|submit/i.test(label) || btn.type === 'submit') {
            flushReport(Date.now())
          }
        }

        document.addEventListener('keydown', onKeyDown, true)
        document.addEventListener('paste', onPaste, true)
        document.addEventListener('click', onClick, true)

        ctx.effect(() => () => {
          document.removeEventListener('keydown', onKeyDown, true)
          document.removeEventListener('paste', onPaste, true)
          document.removeEventListener('click', onClick, true)
          reset()
        })
      },
    }
  },
})
