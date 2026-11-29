import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import type { Book } from '../db/types'
import { findMisplaced, type Misplaced } from '../lib/misplaced'
import { placeLabel } from '../placeLabel'
import { t } from '../th'
import { showToast, undoMoves } from '../components/Toast'

/**
 * เล่มที่เก็บผิดที่: แอปดูจากการวางจริง (ชุดเดียวกันและหมวดเดียวกันอยู่ที่ไหนเป็นส่วนใหญ่) ไม่ใช้ AI
 * เลือกดูรายตู้หรือรายชั้น ติ๊กเล่มที่จะย้าย เปลี่ยนปลายทางได้ แล้วย้ายทีเดียว
 */
export function MisplacedPage() {
  const books = useLiveQuery(() => repo.listBooks(), [])
  const places = useLiveQuery(() => repo.listPlaces(), []) ?? []
  const bookcases = useLiveQuery(() => repo.listBookcases(), []) ?? []
  const categories = useLiveQuery(() => repo.listCategories(), []) ?? []
  const series = useLiveQuery(() => repo.listSeries(), []) ?? []
  // ตัวกรอง: ตู้ ('' = ทุกตู้) และชั้น ('' = ทุกชั้นของตู้ที่เลือก)
  const [caseId, setCaseId] = useState('')
  const [placeId, setPlaceId] = useState('')
  // เล่มที่ผู้ใช้เอาติ๊กออก (ค่าเริ่มต้น = เลือกทุกเล่ม) และปลายทางที่ผู้ใช้เปลี่ยนเอง
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [dest, setDest] = useState<Map<string, string>>(new Map())
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')

  const found = useMemo(() => findMisplaced(books ?? [], places), [books, places])
  const label = useMemo(() => new Map(places.map((p) => [p.id, placeLabel(p, bookcases)])), [places, bookcases])
  const caseOf = useMemo(() => new Map(places.map((p) => [p.id, p.bookcaseId ?? ''])), [places])
  if (!books) return <p className="empty">{t.common.loading}</p>

  const shelves = places.filter((p) => p.kind === 'shelf' || p.kind === 'drawer')
  // ตู้และชั้นที่มีเล่มผิดที่ พร้อมจำนวน (ตัวเลือกของตัวกรอง)
  const countBy = (key: (m: Misplaced) => string) => {
    const out = new Map<string, number>()
    for (const m of found) out.set(key(m), (out.get(key(m)) ?? 0) + 1)
    return out
  }
  const perCase = countBy((m) => caseOf.get(m.from) ?? '')
  const perPlace = countBy((m) => m.from)
  const shown = found.filter((m) => (!caseId || caseOf.get(m.from) === caseId) && (!placeId || m.from === placeId))
  // จัดกลุ่มตามชั้นที่อยู่ตอนนี้ เรียงตามลำดับตู้และชั้น
  const order = new Map(shelves.map((p, i) => [p.id, i]))
  const groups = [...new Set(shown.map((m) => m.from))].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).map((from) => ({ from, rows: shown.filter((m) => m.from === from) }))
  const target = (m: Misplaced) => {
    const to = dest.get(m.book.id)
    return to && label.has(to) ? to : m.to
  }
  const picked = shown.filter((m) => !skip.has(m.book.id) && target(m) !== m.from)
  const name = (b: Book, why: Misplaced['why']) =>
    why === 'series' ? series.find((x) => x.id === b.seriesId)?.name ?? '' : categories.find((c) => c.id === b.categoryId)?.name ?? ''

  async function move() {
    if (!picked.length || busy) return
    if (!window.confirm(t.misplaced.confirm(picked.length))) return
    setBusy(true)
    setError('')
    setDone('')
    try {
      const byDest = new Map<string, string[]>()
      for (const m of picked) byDest.set(target(m), [...(byDest.get(target(m)) ?? []), m.book.id])
      const before = picked.map((m) => ({ id: m.book.id, placeId: m.from as string | null }))
      let moved = 0
      for (const [to, ids] of byDest) moved += await repo.moveBooks(ids, to)
      setDone(t.misplaced.moved(moved))
      if (moved) showToast(t.misplaced.moved(moved), undoMoves(before, (x, to) => repo.moveBooks(x, to)))
    } catch {
      setError(t.misplaced.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>{t.misplaced.title}</h1>
      <p className="muted">{t.misplaced.lead}</p>
      {done && (
        <p className="ok" role="status">
          {done}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {found.length === 0 ? (
        <p className="empty">{t.misplaced.none}</p>
      ) : (
        <>
          <div className="filters misplaced-filters">
            <label>
              {t.misplaced.bookcase}
              <select
                value={caseId}
                onChange={(e) => {
                  setCaseId(e.target.value)
                  setPlaceId('')
                }}
              >
                <option value="">{t.misplaced.allCases(found.length)}</option>
                {bookcases
                  .filter((bc) => perCase.get(bc.id))
                  .map((bc) => (
                    <option key={bc.id} value={bc.id}>
                      {bc.name} ({perCase.get(bc.id)})
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t.misplaced.shelf}
              <select value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
                <option value="">{t.misplaced.allShelves}</option>
                {shelves
                  .filter((p) => perPlace.get(p.id) && (!caseId || p.bookcaseId === caseId))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {caseId ? p.name : label.get(p.id)} ({perPlace.get(p.id)})
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {groups.map((g) => (
            <section key={g.from} className="card misplaced-group">
              <div className="section-head">
                <h2>
                  {label.get(g.from)} <span className="muted">{t.misplaced.count(g.rows.length)}</span>
                </h2>
                <Link className="link" to={`/place/${g.from}`}>
                  {t.misplaced.openShelf}
                </Link>
              </div>
              <ul className="list">
                {g.rows.map((m) => (
                  <li key={m.book.id} className="row misplaced-row">
                    <label className="check misplaced-pick">
                      <input
                        type="checkbox"
                        className="pick"
                        checked={!skip.has(m.book.id)}
                        onChange={() =>
                          setSkip((cur) => {
                            const next = new Set(cur)
                            if (!next.delete(m.book.id)) next.add(m.book.id)
                            return next
                          })
                        }
                      />
                      <span className="row-main">
                        <span className="row-title">{m.book.title}</span>
                        <span className="row-sub">{t.misplaced.why[m.why](name(m.book, m.why), m.there, m.here)}</span>
                      </span>
                    </label>
                    <label className="misplaced-to">
                      <span>{t.misplaced.to}</span>
                      <select value={target(m)} onChange={(e) => setDest((cur) => new Map(cur).set(m.book.id, e.target.value))}>
                        {shelves.map((p) => (
                          <option key={p.id} value={p.id}>
                            {label.get(p.id)}
                            {p.id === m.to ? ` ${t.misplaced.suggested}` : p.id === m.from ? ` ${t.misplaced.stay}` : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="actions misplaced-apply">
            <button className="btn primary" disabled={busy || picked.length === 0} onClick={move}>
              {t.misplaced.move(picked.length)}
            </button>
            <button className="btn" disabled={busy} onClick={() => setSkip(new Set(shown.length && picked.length ? shown.map((m) => m.book.id) : []))}>
              {picked.length ? t.organize.selectNone : t.organize.selectAll}
            </button>
          </div>
        </>
      )}
    </>
  )
}
