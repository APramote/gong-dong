import { useEffect, useState } from 'react'
import { t } from '../th'
import { updateNow } from './UpdateBanner'

const mine = typeof __BUILD__ !== 'undefined' ? __BUILD__ : { time: '', commit: 'dev' }
const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

type State = { kind: 'idle' | 'checking' | 'latest' | 'offline' | 'failed' } | { kind: 'newer'; time: string; commit: string }

/** รุ่นของแอปที่เครื่องนี้ใช้อยู่ และตรวจกับรุ่นล่าสุดบนเว็บ (ไฟล์ version.json ข้างแอป ไม่ผ่านแคช) */
export function VersionCard() {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [updating, setUpdating] = useState(false)
  async function check() {
    setState({ kind: 'checking' })
    let res: Response
    try {
      res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })
    } catch {
      // ต่อไม่ถึงเลย = ไม่มีอินเทอร์เน็ต
      return setState({ kind: 'offline' })
    }
    try {
      if (!res.ok) throw new Error('bad')
      const latest = (await res.json()) as { time?: string; commit?: string }
      if (!latest.time || !latest.commit) throw new Error('bad')
      setState(latest.commit === mine.commit && latest.time === mine.time ? { kind: 'latest' } : { kind: 'newer', time: latest.time, commit: latest.commit })
    } catch {
      setState({ kind: 'failed' })
    }
  }
  // เปิดหน้าตั้งค่า: ตรวจให้หนึ่งครั้ง
  useEffect(() => {
    void check()
  }, [])
  return (
    <section className="card version-card" id="version">
      <h2>{t.version.title}</h2>
      <p>
        {t.version.current} <strong>{when(mine.time) || '—'}</strong> <span className="muted">({mine.commit})</span>
      </p>
      <p role="status" className={state.kind === 'latest' ? 'ok' : state.kind === 'newer' ? 'version-new' : 'muted'}>
        {state.kind === 'checking' && t.version.checking}
        {state.kind === 'latest' && t.version.latest}
        {state.kind === 'offline' && t.version.offline}
        {state.kind === 'failed' && t.version.failed}
        {state.kind === 'newer' && t.version.newer(when(state.time), state.commit)}
      </p>
      <div className="actions">
        {state.kind === 'newer' && (
          <button
            type="button"
            className="btn primary"
            disabled={updating}
            onClick={() => {
              setUpdating(true)
              void updateNow()
            }}
          >
            {updating ? t.version.updating : t.version.update}
          </button>
        )}
        <button type="button" className="btn" disabled={state.kind === 'checking' || updating} onClick={check}>
          {t.version.check}
        </button>
      </div>
    </section>
  )
}
