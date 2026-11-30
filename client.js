/**
 * dsh-moodpulse —— 设置页「心情」面板（Client 半边）
 * 数据全部从 /moodpulse/state 拉（宿主侧只读路由），前端不写任何状态，
 * 除了「清掉没到点的钟」这一个 POST。
 * 展示：这会儿的心情 / 口吻 / 为什么变 / 漂移条件逐条对照 / 挂着的钟 /
 *       上次主动开口 / 最近听过的话 / 现在会注入什么。
 */
window.__ModuleLoader__.load({
  id: 'dsh-moodpulse',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement

    const VERSION = '0.1.0'

    const CSS = [
      '.mop-wrap{display:flex;flex-direction:column;gap:18px;padding:2px 0 10px;font-size:13px;color:var(--dsw-alias-label-primary);max-width:820px}',
      '.mop-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}',
      '.mop-mood{display:flex;align-items:baseline;gap:8px;font-weight:600;line-height:1;letter-spacing:-.02em}',
      '.mop-mood-name{font-size:30px}',
      '.mop-mood-sub{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.mop-sec{display:flex;flex-direction:column;gap:8px}',
      '.mop-sec-title{font-size:11.5px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}',
      '.mop-card{padding:10px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.035));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.09))}',
      '.mop-row{display:flex;align-items:center;gap:10px;padding:3px 0}',
      '.mop-k{font-size:12px;color:var(--dsw-alias-label-secondary);min-width:74px;flex-shrink:0}',
      '.mop-v{font-variant-numeric:tabular-nums}',
      '.mop-tags{display:flex;gap:6px;flex-wrap:wrap}',
      '.mop-tag{font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(74,127,181,.18);color:#7aa9d8;border:1px solid rgba(74,127,181,.34)}',
      '.mop-tag.warm{background:rgba(224,143,168,.16);color:#e08fa8;border-color:rgba(224,143,168,.34)}',
      '.mop-tag.cold{background:rgba(95,120,180,.16);color:#8fa6b8;border-color:rgba(95,120,180,.34)}',
      '.mop-tag.hot{background:rgba(224,112,95,.16);color:#e0705f;border-color:rgba(224,112,95,.34)}',
      '.mop-bar{position:relative;flex:1;height:6px;border-radius:4px;background:rgba(255,255,255,.08)}',
      '.mop-bar i{position:absolute;left:0;top:0;height:100%;border-radius:4px;background:#4a7fb5;transition:width .4s ease}',
      '.mop-blocked{display:flex;flex-direction:column;gap:3px}',
      '.mop-blocked div{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.mop-ok{font-size:12px;color:#63d7d0}',
      '.mop-nudge{display:flex;flex-direction:column;gap:2px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06)}',
      '.mop-nudge:last-child{border-bottom:none}',
      '.mop-nudge-t{display:flex;gap:10px;align-items:baseline}',
      '.mop-nudge-left{font-variant-numeric:tabular-nums;font-weight:600;color:#7aa9d8;min-width:66px}',
      '.mop-nudge-why{font-size:12px;opacity:.86;word-break:break-word}',
      '.mop-pre{white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.55;padding:10px 12px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);max-height:220px;overflow:auto}',
      '.mop-empty{font-size:12px;color:var(--dsw-alias-label-secondary);opacity:.8}',
      '.mop-btn{font-size:12px;padding:4px 12px;border-radius:7px;cursor:pointer;background:rgba(224,112,95,.14);color:#e0705f;border:1px solid rgba(224,112,95,.32)}',
      '.mop-btn:disabled{opacity:.5;cursor:default}',
      '.mop-err{font-size:12px;color:#e0705f}',
    ].join('\n')

    function pad(n) { return String(n).padStart(2, '0') }
    function fmtTime(t) {
      if (!t) return '—'
      const d = new Date(t)
      return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    }
    function fmtLeft(ms) {
      if (ms <= 0) return '到点了'
      const m = Math.round(ms / 60000)
      if (m < 60) return m + ' 分'
      const hh = Math.floor(m / 60)
      return hh + ' 小时' + (m % 60 ? ' ' + (m % 60) + ' 分' : '')
    }
    function fmtAgo(t, now) {
      if (!t) return '—'
      const ms = Math.max(0, now - t)
      const m = Math.round(ms / 60000)
      if (m < 1) return '刚刚'
      if (m < 60) return m + ' 分钟前'
      const hh = Math.floor(m / 60)
      if (hh < 24) return hh + ' 小时前'
      return Math.floor(hh / 24) + ' 天前'
    }

    const CLS_TONE = { warm: '#e08fa8', cold: '#8fa6b8', hot: '#e0705f', mid: '#7aa9d8' }

    function MoodPanel() {
      const [data, setData] = React.useState(null)
      const [err, setErr] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const load = React.useCallback(async () => {
        try {
          const r = await fetch('/moodpulse/state', { cache: 'no-store' })
          const j = await r.json()
          if (j && j.ok) { setData(j); setErr('') } else setErr((j && j.error) || '读不到状态')
        } catch (e) {
          setErr((e && e.message) || String(e))
        }
      }, [])

      React.useEffect(() => {
        load()
        const t = setInterval(load, 5000)
        return () => clearInterval(t)
      }, [load])

      const clearNudges = async () => {
        setBusy(true)
        try {
          await fetch('/moodpulse/nudges/clear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
          await load()
        } catch { /* 清失败下次刷新还在 */ }
        setBusy(false)
      }

      if (!data) {
        return h('div', { className: 'mop-wrap' },
          h('div', { className: 'mop-sec-title' }, '心情'),
          h('div', { className: 'mop-empty' }, err ? ('读不到：' + err) : '读取中…'),
        )
      }

      const mood = data.mood || {}
      const drift = data.drift || {}
      const nudges = data.nudges || []
      const now = data.now || Date.now()
      const tones = Array.isArray(mood.tones) ? mood.tones : []
      const catalog = data.catalog || []
      const clsOf = (code) => {
        const f = catalog.find((x) => x.code === code)
        return f ? f.cls : ''
      }

      const driftPct = Math.min(100, Math.round(((drift.count || 0) / (drift.maxPerDay || 3)) * 100))

      return h('div', { className: 'mop-wrap' },

        // 1. 这会儿
        h('div', { className: 'mop-head' },
          h('div', { className: 'mop-mood' },
            h('span', { className: 'mop-mood-name', style: { color: CLS_TONE[clsOf(mood.emotion)] || 'inherit' } }, mood.label || '？'),
          ),
          h('div', { className: 'mop-mood-sub' },
            (mood.tendency ? '倾向 ' + mood.tendency + ' · ' : '') +
            (mood.at ? '变了 ' + fmtAgo(mood.at, now) : '还没变过') +
            (mood.reason ? ' · ' + mood.reason : '')),
        ),

        // 2. 口吻
        h('div', { className: 'mop-sec' },
          h('div', { className: 'mop-sec-title' }, '这轮的口吻'),
          tones.length
            ? h('div', { className: 'mop-tags' }, tones.map((t, i) => h('span', { key: i, className: 'mop-tag' }, t)))
            : h('div', { className: 'mop-empty' }, '没有口吻——说话的调子跟他这轮的话走'),
        ),

        // 3. 漂移
        h('div', { className: 'mop-sec' },
          h('div', { className: 'mop-sec-title' }, '心情漂移'),
          h('div', { className: 'mop-card' },
            h('div', { className: 'mop-row' },
              h('span', { className: 'mop-k' }, '今天漂了'),
              h('div', { className: 'mop-bar' }, h('i', { style: { width: driftPct + '%' } })),
              h('span', { className: 'mop-v' }, (drift.count || 0) + ' / ' + (drift.maxPerDay || 3)),
            ),
            h('div', { className: 'mop-row' },
              h('span', { className: 'mop-k' }, '上次漂移'),
              h('span', { className: 'mop-v' }, drift.lastDriftAt ? fmtAgo(drift.lastDriftAt, now) : '还没漂过'),
            ),
            h('div', { className: 'mop-row' },
              h('span', { className: 'mop-k' }, '上次说话'),
              h('span', { className: 'mop-v' }, mood.lastUserAt ? fmtAgo(mood.lastUserAt, now) : '没记到'),
            ),
            h('div', { className: 'mop-row' },
              h('span', { className: 'mop-k' }, '下次检查'),
              h('span', { className: 'mop-v' }, drift.nextCheckAt ? fmtLeft(drift.nextCheckAt - now) + '后' : '—'),
            ),
            drift.canDriftNow
              ? h('div', { className: 'mop-ok' }, '条件都齐了，这一拍就能凭空长出情绪')
              : h('div', { className: 'mop-blocked' },
                  (drift.blockedBy || []).map((r, i) => h('div', { key: i }, '· ' + r)),
                ),
          ),
        ),

        // 4. 挂着的钟
        h('div', { className: 'mop-sec' },
          h('div', { className: 'mop-sec-title' }, '挂着的钟（自己会到点开口）'),
          nudges.length
            ? h('div', { className: 'mop-card' },
                nudges.map((n) => h('div', { key: n.id, className: 'mop-nudge' },
                  h('div', { className: 'mop-nudge-t' },
                    h('span', { className: 'mop-nudge-left' }, fmtLeft(n.at - now)),
                    h('span', { className: 'mop-nudge-why' }, n.why || '（没说为什么）'),
                  ),
                  h('div', { className: 'mop-nudge-t' },
                    h('span', { className: 'mop-k', style: { minWidth: 0 } }, fmtTime(n.at)),
                    h('span', { className: 'mop-empty' }, 'id ' + n.id),
                  ),
                )),
                h('div', { style: { paddingTop: 8 } },
                  h('button', { className: 'mop-btn', disabled: busy, onClick: clearNudges }, busy ? '清中…' : '全部清掉'),
                ),
              )
            : h('div', { className: 'mop-empty' }, '一个钟都没挂——它这会儿不会自己开口'),
        ),

        // 5. 上次主动开口
        h('div', { className: 'mop-sec' },
          h('div', { className: 'mop-sec-title' }, '上次主动开口'),
          data.lastNudgeText
            ? h('div', { className: 'mop-pre' }, data.lastNudgeText + '\n' + h('span', { style: { opacity: .6 } }, fmtTime(data.lastNudgeAt)))
            : h('div', { className: 'mop-empty' }, '还没主动说过话'),
        ),

        // 6. 最近听过的话
        h('div', { className: 'mop-sec' },
          h('div', { className: 'mop-sec-title' }, '最近听到的（判断情绪的依据）'),
          (data.recentTexts || []).length
            ? h('div', { className: 'mop-card' }, data.recentTexts.map((t, i) =>
                h('div', { key: i, className: 'mop-nudge-why', style: { padding: '3px 0', opacity: 1 - i * 0.1 } }, '· ' + t)))
            : h('div', { className: 'mop-empty' }, '还没听到什么'),
        ),

        // 7. 注入预览
        h('div', { className: 'mop-sec' },
          h('div', { className: 'mop-sec-title' }, '这会儿会注入什么'),
          data.injection
            ? h('div', { className: 'mop-pre' }, data.injection)
            : h('div', { className: 'mop-empty' }, '什么都不注入——平静的时候不念台词'),
        ),

        // 8. 脚注
        h('div', { className: 'mop-empty' }, 'dsh-moodpulse v' + (data.version || VERSION) +
          ' · 状态在 ' + (data.storeDir || '~/.dsh/moodpulse') +
          (err ? ' · 读取出错：' + err : '')),
      )
    }

    function createOwnedStyle(css) {
      const el = document.createElement('style')
      el.setAttribute('data-moodpulse', '1')
      el.textContent = css
      document.head.appendChild(el)
      return el
    }

    function apply(ctx) {
      const styleEl = createOwnedStyle(CSS)
      ctx.effect(() => () => { try { styleEl.remove() } catch (e) { /* ignore */ } }, 'moodpulse: styles')

      const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
      if (!slots || typeof slots.register !== 'function') return

      let disposed = false
      let disposeEntry = null
      let timer = null
      const SLOT = { name: 'settings.section', id: 'moodpulse', order: 27, label: '心情', inject: () => ({}) }

      const tryRegister = () => {
        if (disposed) return
        try { if (disposeEntry) { disposeEntry(); disposeEntry = null } } catch (e) { /* 旧条目已卸载 */ }
        try {
          disposeEntry = slots.register(SLOT, MoodPanel)
        } catch (e) {
          disposeEntry = null
          timer = setTimeout(tryRegister, 400) // 声明还没上 ledger，稍后再试
        }
      }
      tryRegister()

      ctx.effect(() => () => {
        disposed = true
        if (timer) { try { clearTimeout(timer) } catch (e) { /* ignore */ } }
        try { if (disposeEntry) disposeEntry() } catch (e) { /* ignore */ }
      }, 'moodpulse: settings section')
    }

    exports.apply = apply
    exports.inject = {}
    return exports
  },
})
