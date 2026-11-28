import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import { BookRow } from '../components/BookRow'
import { bestOf, duplicateGroups, ignoreGroup, loadIgnored } from '../lib/duplicates'
import { placeLabel } from '../placeLabel'
import { t } from '../th'

/** เล่มซ้ำ: กลุ่มหนังสือที่น่าจะเป็นเล่มเดียวกัน เลือกเล่มที่จะเก็บแล้วรวม หรือบอกว่ามีหลายเล่มจริง */
export function DuplicatesPage() {
  const books = useLiveQuery(() => repo.listBooks(), [])
  const places = useLiveQuery(() => repo.listPlaces(), []) ?? []
  const bookcases = useLiveQuery(() => repo.listBookcases(), []) ?? []
  const [ignored, setIgnored] = useState(loadIgnored)
  // เล่มที่ผู้ใช้เลือกเก็บ (จำเป็นรายเล่ม กลุ่มเปลี่ยนสมาชิกแล้วตัวเลือกยังอยู่) ไม่เลือก = เล่มที่ข้อมูลมากที่สุด
  const [keep, setKeep] = useState<Set<string>>(new Set())
  // เล่มที่ผู้ใช้บอกว่าไม่ต้องรวม (ไม่ลบ)
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  const groups = useMemo(() => duplicateGroups(books ?? [], ignored), [books, ignored])
  const labels = useMemo(() => new Map(places.map((p) => [p.id, placeLabel(p, bookcases)])), [places, bookcases])
  if (!books) return <p className="empty">{t.common.loading}</p>

  const where = (placeId: string | null, takenAt: number | null) => (takenAt ? t.library.inHand : (placeId && labels.get(placeId)) || t.library.noPlace)

  return (
    <>
      <h1>{t.dup.title}</h1>
      <p className="muted">{groups.length ? t.dup.hint(groups.length) : t.dup.none}</p>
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
      {groups.map((g) => {
        const key = g.map((b) => b.id).join('|')
        const chosen = g.find((b) => keep.has(b.id)) ?? bestOf(g)
        const gone = g.filter((b) => b.id !== chosen.id && !skip.has(b.id))
        return (
          <section key={key} className="card dup-group">
            <ul className="list">
              {g.map((b) => (
                <BookRow
                  key={b.id}
                  book={b}
                  detail
                  highlight={b.id === chosen.id}
                  place={where(b.placeId, b.takenAt)}
                  actions={
                    <span className="dup-keep">
                      <label className="check">
                        <input
                          type="radio"
                          name={`keep-${key}`}
                          checked={b.id === chosen.id}
                          onChange={() =>
                            setKeep((cur) => {
                              const next = new Set(cur)
                              for (const x of g) next.delete(x.id)
                              return next.add(b.id)
                            })
                          }
                        />
                        <span>{t.dup.keep}</span>
                      </label>
                      {b.id !== chosen.id && (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={!skip.has(b.id)}
                            onChange={() =>
                              setSkip((cur) => {
                                const next = new Set(cur)
                                if (!next.delete(b.id)) next.add(b.id)
                                return next
                              })
                            }
                          />
                          <span>{t.dup.remove}</span>
                        </label>
                      )}
                    </span>
                  }
                />
              ))}
            </ul>
            <div className="actions">
              <button
                className="btn primary"
                disabled={busy !== '' || gone.length === 0}
                onClick={async () => {
                  if (!window.confirm(t.dup.confirm(chosen.title, where(chosen.placeId, chosen.takenAt), gone.length))) return
                  setBusy(key)
                  setError('')
                  try {
                    const n = await repo.mergeBooks(chosen.id, gone.map((b) => b.id))
                    setDone('')
                    if (n) setDone(t.dup.merged(n))
                    else setError(t.dup.failed)
                  } catch {
                    setError(t.dup.failed)
                  } finally {
                    setBusy('')
                  }
                }}
              >
                {t.dup.merge(gone.length)}
              </button>
              <button
                className="btn"
                disabled={busy !== ''}
                onClick={() => {
                  ignoreGroup(g)
                  setIgnored(loadIgnored())
                }}
              >
                {t.dup.notDup}
              </button>
            </div>
          </section>
        )
      })}
    </>
  )
}
