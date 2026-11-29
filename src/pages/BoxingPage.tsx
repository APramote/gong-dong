import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import type { Book } from '../db/types'
import { disliked, ruleAdvice } from '../lib/organize'
import { footprint } from '../lib/capacity'
import { placeLabel } from '../placeLabel'
import { showToast, undoMoves } from '../components/Toast'
import { ratingText } from '../components/Rating'
import { t } from '../th'

/**
 * แนะนำเก็บลงกล่อง: เล่มที่อ่านจบหรือเลิกอ่านและไม่ได้แตะเกิน 1 ปี หรือได้มะเขือ 3 ลูกขึ้นไป (เล่ม 4 ดาวขึ้นไปอยู่บนชั้นต่อ)
 * แอปตัดสินจากสถานะ คะแนน และประวัติการอ่าน ไม่ใช้ AI ดูรายตู้หรือรายชั้น เลือกกล่องปลายทาง แล้วย้ายทีเดียว
 */
export function BoxingPage() {
  const books = useLiveQuery(() => repo.listBooks(), [])
  const placesLive = useLiveQuery(() => repo.listPlaces(), [])
  const bookcases = useLiveQuery(() => repo.listBookcases(), []) ?? []
  const sessionsLive = useLiveQuery(() => repo.listSessions(), [])
  const places = placesLive ?? []
  const sessions = sessionsLive ?? []
  // เล่มในชุดที่ยังมีเล่มอื่นไม่เข้าเกณฑ์: ไม่ติ๊กให้ก่อน ผู้ใช้ติ๊กเองได้ (ชุดจะได้ไม่ถูกแยกโดยไม่ตั้งใจ)
  const [force, setForce] = useState<Set<string>>(new Set())
  const [caseId, setCaseId] = useState('')
  const [placeId, setPlaceId] = useState('')
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [box, setBox] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')

  const advice = useMemo(() => ruleAdvice(books ?? [], places, sessions), [books, places, sessions])
  const label = useMemo(() => new Map(places.map((p) => [p.id, placeLabel(p, bookcases)])), [places, bookcases])
  const caseOf = useMemo(() => new Map(places.map((p) => [p.id, p.bookcaseId ?? ''])), [places])
  // รอข้อมูลครบก่อนตัดสิน (ที่เก็บและประวัติการอ่านยังไม่มา จะเสนอเล่มผิด)
  if (!books || !placesLive || !sessionsLive) return <p className="empty">{t.common.loading}</p>

  const found = advice.toBox
  const boxes = places.filter((p) => p.kind === 'box')
  const target = boxes.some((p) => p.id === box) ? box : (boxes[0]?.id ?? '')
  const count = (key: (b: Book) => string) => {
    const out = new Map<string, number>()
    for (const b of found) out.set(key(b), (out.get(key(b)) ?? 0) + 1)
    return out
  }
  const perCase = count((b) => caseOf.get(b.placeId!) ?? '')
  const perPlace = count((b) => b.placeId!)
  // ตัวกรองที่ไม่มีเล่มเหลือแล้ว (เก็บลงกล่องไปหมด) กลับเป็น "ทั้งหมด" เอง
  const caseSel = perCase.get(caseId) ? caseId : ''
  const placeSel = perPlace.get(placeId) ? placeId : ''
  const shown = found.filter((b) => (!caseSel || caseOf.get(b.placeId!) === caseSel) && (!placeSel || b.placeId === placeSel))
  // ชุดที่ยังมีเล่มบนชั้นที่ไม่เข้าเกณฑ์เก็บลงกล่อง
  const foundIds = new Set(found.map((b) => b.id))
  const kindOf = new Map(places.map((p) => [p.id, p.kind]))
  const split = new Set(
    books.filter((b) => b.seriesId && !foundIds.has(b.id) && !(b.placeId && kindOf.get(b.placeId) === 'box')).map((b) => b.seriesId!),
  )
  const inSplit = (b: Book) => Boolean(b.seriesId && split.has(b.seriesId))
  const ticked = (b: Book) => (inSplit(b) ? force.has(b.id) : !skip.has(b.id))
  const order = new Map(places.map((p, i) => [p.id, i]))
  const groups = [...new Set(shown.map((b) => b.placeId!))].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).map((from) => ({ from, rows: shown.filter((b) => b.placeId === from) }))
  const picked = shown.filter(ticked)
  const freed = Math.round(picked.reduce((n, b) => n + footprint(b), 0))
  const why = (b: Book) => (disliked(b) ? t.boxing.whyDisliked(ratingText(b)) : b.status === 'dropped' ? t.boxing.whyDropped : t.boxing.whyDone)

  async function move() {
    if (!picked.length || !target || busy) return
    if (!window.confirm(t.boxing.confirm(picked.length, label.get(target) ?? ''))) return
    setBusy(true)
    setError('')
    setDone('')
    try {
      const before = picked.map((b) => ({ id: b.id, placeId: b.placeId }))
      const moved = await repo.moveBooks(picked.map((b) => b.id), target)
      if (!moved) setError(t.misplaced.failed)
      else setDone(t.boxing.moved(moved, label.get(target) ?? ''))
      if (moved) showToast(t.boxing.moved(moved, label.get(target) ?? ''), undoMoves(before, (x, to) => repo.moveBooks(x, to)))
    } catch {
      setError(t.misplaced.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>{t.boxing.title}</h1>
      <p className="muted">{t.boxing.lead}</p>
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
        <p className="empty">{t.boxing.none}</p>
      ) : (
        <>
          <div className="filters misplaced-filters">
            <label>
              {t.misplaced.bookcase}
              <select
                value={caseSel}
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
              <select value={placeSel} onChange={(e) => setPlaceId(e.target.value)}>
                <option value="">{t.misplaced.allShelves}</option>
                {places
                  .filter((p) => perPlace.get(p.id) && (!caseSel || p.bookcaseId === caseSel))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {caseSel ? p.name : label.get(p.id)} ({perPlace.get(p.id)})
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {groups.map((g) => (
            <section key={g.from} className="card misplaced-group">
              <div className="section-head">
                <h2>
                  {label.get(g.from)} <span className="muted">{t.boxing.count(g.rows.length)}</span>
                </h2>
                <Link className="link" to={`/place/${g.from}`}>
                  {t.misplaced.openShelf}
                </Link>
              </div>
              <ul className="list">
                {g.rows.map((b) => (
                  <li key={b.id}>
                    <label className="row pick-row">
                      <input
                        type="checkbox"
                        className="pick"
                        checked={ticked(b)}
                        onChange={() =>
                          (inSplit(b) ? setForce : setSkip)((cur) => {
                            const next = new Set(cur)
                            if (!next.delete(b.id)) next.add(b.id)
                            return next
                          })
                        }
                      />
                      <span className="row-main">
                        <span className="row-title">{b.title}</span>
                        <span className="row-sub">{[b.authors, why(b)].filter(Boolean).join(' · ')}</span>
                        {inSplit(b) && <span className="row-sub misplaced-full">{t.boxing.split}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="actions misplaced-apply boxing-apply">
            {boxes.length === 0 ? (
              <>
                <span className="muted">{t.organize.noBox}</span>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={async () => {
                    // กันแตะซ้ำ: สร้างกล่องเดียว
                    setBusy(true)
                    try {
                      setBox(await repo.addPlace('box', { name: t.boxing.newBox, location: '', label: '' }))
                    } catch {
                      setError(t.misplaced.failed)
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  {t.organize.createBox}
                </button>
              </>
            ) : (
              <>
                <label className="inline-label">
                  {t.boxing.to}
                  <select value={target} onChange={(e) => setBox(e.target.value)}>
                    {boxes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {label.get(p.id)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn primary" disabled={busy || picked.length === 0} onClick={move}>
                  {t.boxing.move(picked.length)}
                </button>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    const ids = shown.map((b) => b.id)
                    const clear = picked.length > 0
                    setSkip((cur) => {
                      const next = new Set(cur)
                      for (const x of ids) clear ? next.add(x) : next.delete(x)
                      return next
                    })
                    if (clear) setForce((cur) => new Set([...cur].filter((x) => !ids.includes(x))))
                  }}
                >
                  {picked.length ? t.organize.selectNone : t.organize.selectAll}
                </button>
                {picked.length > 0 && <span className="muted">{t.boxing.freed(freed)}</span>}
              </>
            )}
          </div>
        </>
      )}
      {advice.outOfBox.length > 0 && (
        <p className="muted">
          {t.boxing.outOfBox(advice.outOfBox.length)}{' '}
          <Link className="link" to="/organize">
            {t.boxing.outOfBoxLink}
          </Link>
        </p>
      )}
    </>
  )
}
