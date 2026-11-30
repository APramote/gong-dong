import { useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import type { Book, ReadingSession } from '../db/types'
import { formatSpan, pace } from '../lib/stats'
import { placeLabel } from '../placeLabel'
import { t } from '../th'
import { PlaceSelect } from './PlaceSelect'

const toNumber = (v: string) => {
  const n = parseInt(v, 10)
  return Number.isFinite(n) && n >= 0 ? n : null
}
/** เพดานเวลาอ่านที่แอปประเมินให้ต่อครั้ง (นาที) — เท่ากับเพดานใน repo */
const MAX_ESTIMATE = 180

/**
 * ฟอร์มวางคืน: วางที่ไหน คั่นไว้หน้าไหน อ่านไปนานแค่ไหน และอ่านจบหรือยัง
 * เวลาที่หยิบออกไป (อาจหลายวัน) กับเวลาอ่านจริงแยกกัน: แอปประเมินเวลาอ่านจากจำนวนหน้า ผู้ใช้แก้ได้
 */
export function ReturnForm({
  book,
  placeExists,
  onDone,
  onCancel,
}: {
  book: Book
  /** ไม่ใช้แล้ว คงไว้ให้ผู้เรียกเดิมส่งมาได้ */
  session?: ReadingSession
  placeExists: (id: string) => boolean
  onDone: () => void
  onCancel: () => void
}) {
  const places = useLiveQuery(() => repo.listPlaces(), []) ?? []
  const bookcases = useLiveQuery(() => repo.listBookcases(), []) ?? []
  const sessions = useLiveQuery(() => repo.listSessions(), []) ?? []
  const [now] = useState(Date.now)
  const [page, setPage] = useState(book.currentPage?.toString() ?? '')
  // ที่เดิมถูกลบไปแล้ว ให้เริ่มที่ "ยังไม่ระบุที่เก็บ"
  const origin = book.takenFrom && placeExists(book.takenFrom) ? book.takenFrom : null
  const [placeId, setPlaceId] = useState<string | null>(origin)
  // เล่มที่อ่านจบอยู่แล้ว หรือคั่นไว้ถึงหน้าสุดท้าย ถือว่าอ่านจบ (แก้ได้) — หยิบเล่มที่จบแล้วมาเปิดดู วางคืนต้องไม่กลายเป็น "กำลังอ่าน"
  const [finished, setFinished] = useState(
    book.status === 'done' || Boolean(book.pages && book.currentPage && book.currentPage >= book.pages),
  )
  /** เวลาอ่านที่ผู้ใช้แก้เอง — null = ใช้ค่าที่แอปประเมิน */
  const [typed, setTyped] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const originRow = origin ? places.find((p) => p.id === origin) : undefined
  const originLabel = originRow ? placeLabel(originRow, bookcases) : ''

  // หน้าที่จะบันทึก และจำนวนหน้าที่อ่านเพิ่มรอบนี้ (คิดแบบเดียวกับตอนบันทึก)
  const n = toNumber(page)
  const endPage = finished && book.pages ? book.pages : n !== null && book.pages ? Math.min(n, book.pages) : n
  const rereading = book.status === 'done' && endPage !== null && endPage < (book.currentPage ?? 0)
  const pages = endPage !== null ? Math.max(0, endPage - (rereading ? 0 : (book.currentPage ?? 0))) : 0
  // เวลาที่หยิบออกไป แสดงแยกจากเวลาอ่าน (ไม่ใช้จำกัดค่าประเมิน: บางคนอ่านก่อนแล้วค่อยมากดหยิบและวางคืนทีเดียว)
  const heldMs = Math.max(0, now - (book.takenAt ?? now))
  const estimate = pages > 0 ? Math.min(MAX_ESTIMATE, Math.max(1, Math.round(pages * pace(sessions)))) : 0
  const typedMinutes = typed === null ? null : toNumber(typed)

  function onPage(v: string) {
    setPage(v)
    const x = toNumber(v)
    if (book.pages && x !== null) setFinished(x >= book.pages)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    // ผู้ใช้แก้เวลาเอง = เวลาจริง · ไม่แก้ = ค่าที่แอปประเมิน (จดไว้ว่าเป็นค่าประมาณ)
    const own = typed !== null && typed.trim() !== ''
    const minutes = own ? Math.min(1440, typedMinutes ?? 0) || null : typed === null && estimate ? estimate : null
    await repo.returnBook(book.id, {
      placeId,
      // เลขหน้าเกินจำนวนหน้าของเล่ม ใช้หน้าสุดท้าย
      page: n !== null && book.pages ? Math.min(n, book.pages) : n,
      minutes,
      estimated: !own && minutes !== null,
      finished,
    })
    onDone()
  }

  return (
    <form className="form inline-form" onSubmit={submit}>
      {originLabel && (
        <p className="return-origin" role="note">
          {t.reading.returnOrigin(originLabel)}
        </p>
      )}
      <PlaceSelect label={t.reading.returnTo} value={placeId} onChange={setPlaceId} />
      {originLabel && placeId !== origin && (
        <p className="return-warn" role="alert">
          {t.reading.returnElsewhere(originLabel)}{' '}
          <button type="button" className="link-btn" onClick={() => setPlaceId(origin)}>
            {t.reading.returnBack}
          </button>
        </p>
      )}
      <label className="narrow">
        {t.reading.page}
        <input inputMode="numeric" value={page} onChange={(e) => onPage(e.target.value)} onFocus={(e) => e.target.select()} />
        {book.pages && <span className="muted">{t.reading.ofPages(book.pages)}</span>}
      </label>
      <label className="check">
        <input type="checkbox" checked={finished} onChange={(e) => setFinished(e.target.checked)} />
        {t.reading.finished}
      </label>
      <label className="narrow">
        {t.reading.readMinutes}
        <input
          inputMode="numeric"
          value={typed ?? (estimate ? String(estimate) : '')}
          onChange={(e) => setTyped(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
        <span className="muted">
          {typed === null && estimate ? t.reading.readEstimated(pages) : typed === null ? t.reading.readNoPages : t.reading.readOwn}
        </span>
      </label>
      <p className="muted return-held">{t.reading.heldFor(formatSpan(heldMs))}</p>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={saving}>
          {t.reading.save}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t.common.cancel}
        </button>
      </div>
    </form>
  )
}
