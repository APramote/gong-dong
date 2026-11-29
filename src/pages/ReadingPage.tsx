import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import type { Book, ReadingSession } from '../db/types'
import { CoverFull, CoverThumb } from '../components/Cover'
import { categoryHue } from '../components/BookRow'
import { Ring } from '../components/Ring'
import { useCategoryNames } from '../lib/categoryNames'
import { aiOn, aiReady, askJson } from '../lib/ai'
import { aiErrorText } from '../lib/aiError'
import { buildRecommendPrompt, clearAiPicks, loadAiPicks, PICKS_DAYS, readRecommend, recommendSchema, saveAiPicks } from '../lib/recommend'
import { CheckInForm } from '../components/CheckInForm'
import { ReturnForm } from '../components/ReturnForm'
import { SessionList } from '../components/SessionList'
import { WEEKDAYS_SHORT } from '../lib/dashboard'
import { clock, dayKey, daysAgo, formatMinutes, pagesOf, readingStats, timeAgo, timerTotal } from '../lib/stats'
import { placeLabel } from '../placeLabel'
import { t } from '../th'

/** แถบเวลาอ่าน 7 วันล่าสุด วันนี้อยู่ขวาสุด */
function WeekStrip({ sessions, now }: { sessions: ReadingSession[]; now: number }) {
  const days = useMemo(() => {
    const per = new Map<string, { minutes: number; pages: number }>()
    for (const s of sessions) {
      if (s.endedAt === null || s.deletedAt !== null) continue
      const d = per.get(dayKey(s.endedAt)) ?? { minutes: 0, pages: 0 }
      d.minutes += s.minutes ?? 0
      d.pages += pagesOf(s)
      per.set(dayKey(s.endedAt), d)
    }
    return Array.from({ length: 7 }, (_, i) => {
      const at = daysAgo(now, 6 - i)
      return { key: dayKey(at), day: new Date(at).getDay(), ...(per.get(dayKey(at)) ?? { minutes: 0, pages: 0 }) }
    })
  }, [sessions, now])
  // แท่งแสดงจำนวนหน้า (สิ่งที่บันทึกจริง) วันที่มีแต่เวลา (ประวัติแบบเก่า) ใช้เวลาแทนให้ยังเห็นว่าได้อ่าน
  const byPages = days.some((d) => d.pages > 0)
  const value = (d: (typeof days)[number]) => (byPages ? d.pages || (d.minutes ? 1 : 0) : d.minutes)
  const max = Math.max(byPages ? 20 : 30, ...days.map(value))
  const total = days.reduce((n, d) => n + d.minutes, 0)
  const tip = (d: (typeof days)[number]) =>
    [d.pages ? t.dash.pagesN(d.pages) : '', d.minutes ? formatMinutes(d.minutes) : ''].filter(Boolean).join(' · ') || '–'
  return (
    <div className="week">
      <div
        className="week-bars"
        role="img"
        aria-label={`${t.reading.weekLabel}: ${days.map((d) => `${WEEKDAYS_SHORT[d.day]} ${tip(d)}`).join(', ')}`}
      >
        {days.map((d, i) => (
          <div className={`week-day${i === 6 ? ' today' : ''}`} key={d.key} title={tip(d)}>
            <span className="week-track">
              <span className={value(d) ? 'week-fill' : 'week-dot'} style={value(d) ? { height: `${Math.max(8, (value(d) / max) * 100)}%` } : undefined} />
            </span>
            <span className="week-label">{WEEKDAYS_SHORT[d.day]}</span>
          </div>
        ))}
      </div>
      <span className="muted">
        {t.reading.week(
          days.reduce((n, d) => n + d.pages, 0),
          total ? formatMinutes(total) : '',
        )}
      </span>
    </div>
  )
}

const DAY = 86400000

/** หนังสือที่พกอยู่หนึ่งเล่ม: ปก ความคืบหน้า ปุ่มคั่นหน้า และนาฬิกา (ถ้าอยากจับเวลา) */
function Desk({
  book,
  session,
  reads,
  from,
  placeExists,
}: {
  book: Book
  session: ReadingSession | undefined
  /** การคั่นหน้าของเล่มนี้ (ใหม่สุดก่อน) */
  reads: ReadingSession[]
  from: string
  placeExists: (id: string) => boolean
}) {
  const [mode, setMode] = useState<'idle' | 'checkin' | 'return'>('idle')
  const running = Boolean(session?.timerStartedAt)
  // นาฬิกาเดินเฉพาะในการ์ดนี้ ทุกวินาทีตอนจับเวลา ส่วนอื่นของหน้าไม่ต้องวาดใหม่ตาม
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), running ? 1000 : 60000)
    return () => clearInterval(id)
  }, [running, session?.timerMs])
  const timer = session ? timerTotal(session, now) : 0
  const pct = book.pages && book.currentPage ? Math.min(100, (book.currentPage / book.pages) * 100) : 0

  const todayPages = reads.filter((r) => dayKey(r.endedAt!) === dayKey(now)).reduce((n, r) => n + pagesOf(r), 0)
  // ความเร็วช่วง 7 วันล่าสุดของเล่มนี้ ใช้บอกว่าอีกกี่วันจบ
  const weekPages = reads.filter((r) => now - r.endedAt! < 7 * DAY).reduce((n, r) => n + pagesOf(r), 0)
  const left = book.pages && book.currentPage ? book.pages - book.currentPage : 0
  const estimate = weekPages > 0 && left > 0 ? Math.ceil(left / (weekPages / 7)) : 0
  // อ่านน้อยมากช่วงนี้ ตัวเลขจะเป็นปี ๆ ไม่ช่วยอะไร ไม่ต้องแสดง
  const daysLeft = estimate <= 180 ? estimate : 0
  const atEnd = Boolean(book.pages && book.currentPage && book.currentPage >= book.pages)
  const checkInBtn = useRef<HTMLButtonElement>(null)
  /** ปิดฟอร์มแล้วคืนโฟกัสไปที่ปุ่มคั่นหน้า (ผู้ใช้คีย์บอร์ดและโปรแกรมอ่านหน้าจอไม่หลุดตำแหน่ง) */
  const close = () => {
    setMode('idle')
    setTimeout(() => checkInBtn.current?.focus(), 0)
  }
  // พกมานานแต่ไม่ได้คั่นหน้าเลย ถามเบา ๆ
  const lastTouch = Math.max(book.takenAt ?? 0, reads[0]?.endedAt ?? 0)
  const staleDays = Math.floor((now - lastTouch) / DAY)

  return (
    <article className={`desk${running ? ' is-running' : ''}`}>
      <div className="desk-top">
        <Link to={`/book/${book.id}`} className="desk-cover" aria-label={book.title}>
          <CoverThumb bookId={book.id} title={book.title} color={book.spineColor} />
        </Link>
        <div className="desk-info">
          <Link to={`/book/${book.id}`} className="desk-title">
            {book.title}
          </Link>
          {book.authors && <span className="muted">{book.authors}</span>}
          <span className="row-sub">
            {book.currentPage ? t.reading.progress(book.currentPage, book.pages) : t.reading.notStarted}
          </span>
          {pct > 0 && (
            <span className="progress" aria-hidden>
              <span style={{ width: `${pct}%` }} />
            </span>
          )}
          {(todayPages > 0 || daysLeft > 0) && (
            <span className="desk-note">
              {[todayPages > 0 ? t.reading.readToday(todayPages) : '', daysLeft > 0 ? t.reading.forecast(daysLeft) : '']
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
          <span className="row-sub">{t.reading.carrying(from, timeAgo(book.takenAt!, now))}</span>
        </div>
      </div>

      {staleDays >= 7 && mode === 'idle' && <p className="muted stale">{t.reading.stale(staleDays)}</p>}

      {(timer > 0 || running) && (
        <div className="desk-clock" aria-live="off">
          <span className="clock">{clock(timer)}</span>
          <span className="clock-state">
            {running && <span className="pulse" aria-hidden />}
            {running ? t.reading.readingNow : t.reading.paused}
          </span>
        </div>
      )}

      {mode === 'checkin' ? (
        <CheckInForm
          book={book}
          timerMinutes={timer > 0 ? Math.max(1, Math.round(timer / 60000)) : 0}
          onDone={close}
          onCancel={close}
        />
      ) : mode === 'return' ? (
        <ReturnForm book={book} placeExists={placeExists} onDone={() => setMode('idle')} onCancel={close} />
      ) : (
        <div className="actions">
          {/* อ่านถึงหน้าสุดท้ายแล้ว ขั้นต่อไปคือวางคืน (ฟอร์มวางคืนติ๊กอ่านจบไว้ให้) */}
          <button ref={checkInBtn} className={`btn ${atEnd ? '' : 'primary'}`} onClick={() => setMode('checkin')}>
            {t.reading.checkIn}
          </button>
          <button className={`btn ${atEnd ? 'primary' : ''}`} onClick={() => setMode('return')}>
            {t.reading.return}
          </button>
          <button className="link-btn push" onClick={() => repo.toggleTimer(book.id)}>
            <span aria-hidden>{running ? '❚❚ ' : '▶ '}</span>
            {running ? t.reading.pause : t.reading.go}
          </button>
        </div>
      )}
    </article>
  )
}

/** มือว่าง: เสนอเล่มจากกองดองให้หยิบ — การ์ดปกชัด มีคำโปรยชวนอ่าน และให้ AI เลือกจากประวัติการอ่านได้ */
function Suggestions({ books, sessions }: { books: Book[]; sessions: ReadingSession[] }) {
  const navigate = useNavigate()
  const names = useCategoryNames()
  const [ai, setAi] = useState(loadAiPicks)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // เล่มที่ให้มะเขือ 3 ลูกขึ้นไปไม่นำมาแนะนำ
  const dong = books.filter((b) => b.status === 'dong' && !b.takenAt && (b.rating ?? 0) > -3)
  const picks: { book: Book; note: string; reason?: string }[] = []
  const add = (b: Book | undefined, note: string, reason?: string) => b && !picks.some((p) => p.book.id === b.id) && picks.push({ book: b, note, reason })
  // คำแนะนำของ AI (จำไว้ในเครื่อง): แสดงเฉพาะเล่มที่ยังดองอยู่ เล่มที่หยิบหรืออ่านไปแล้วหลุดออกเอง
  // ใช้เมื่อเปิด AI อยู่และคำแนะนำยังไม่เก่าเกินไป
  const fresh = aiOn() && ai && Date.now() - ai.at < PICKS_DAYS * 86400000 ? ai.picks : []
  const aiPicks = fresh.map((p) => ({ ...p, book: dong.find((b) => b.id === p.bookId) })).filter((p) => p.book)
  for (const p of aiPicks) add(p.book, t.reading.aiPick, p.reason)
  // AI เลือกมาไม่ครบ 3 หรือบางเล่มถูกหยิบไปแล้ว: เติมด้วยคำแนะนำปกติให้ครบ
  if (picks.length < 3) {
    const shortest = dong.filter((b) => b.pages).sort((a, b) => a.pages! - b.pages!)[0]
    add(shortest, t.reading.suggestShort(shortest?.pages ?? 0))
    const oldest = [...dong].sort((a, b) => a.createdAt - b.createdAt)[0]
    add(oldest, oldest ? t.dash.oldest(new Date(oldest.createdAt).toLocaleDateString('th-TH', { month: 'short', year: '2-digit' })) : '')
    const newest = [...dong].sort((a, b) => b.createdAt - a.createdAt)[0]
    add(newest, newest ? timeAgo(newest.createdAt) : '')
    // เกณฑ์ข้างบนชี้เล่มซ้ำกัน: เติมให้ครบ 3 ใบ เล่มที่มีคำโปรยหรือเรื่องย่อก่อน
    for (const b of [...dong].sort((x, y) => Number(Boolean(y.blurb || y.synopsis)) - Number(Boolean(x.blurb || x.synopsis)))) {
      if (picks.length >= 3) break
      add(b, t.reading.suggestMore)
    }
    picks.splice(3)
  }

  async function askAi() {
    setBusy(true)
    setError('')
    try {
      // ขอชุดใหม่: ไม่เสนอเล่มของชุดที่แสดงอยู่ซ้ำ (ถ้ากองดองมีพอให้เลือก)
      const shown = new Set(aiPicks.map((p) => p.bookId))
      const input = buildRecommendPrompt(books, sessions, (b) => (b.categoryId && names.get(b.categoryId)) || '', Date.now(), Math.random, dong.length - shown.size >= 3 ? shown : new Set())
      const got = readRecommend(await askJson(input.prompt, recommendSchema), input)
      if (!got.length) return setError(t.reading.aiNone)
      saveAiPicks(got)
      setAi({ at: Date.now(), picks: got })
    } catch (e) {
      setError(aiErrorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="empty-hand">
      <h2>{t.reading.emptyTitle}</h2>
      <p className="muted">
        {books.length === 0 ? t.reading.noBooksLead : dong.length ? (aiPicks.length ? t.reading.aiLead : t.reading.emptyLead) : t.reading.noDongLead}
      </p>
      {dong.length === 0 && (
        <Link to={books.length === 0 ? '/add' : '/'} className="btn">
          {books.length === 0 ? t.reading.addFirst : t.reading.goLibrary}
        </Link>
      )}
      {picks.length > 0 && (
        <ul className="rec-cards">
          {picks.map(({ book, note, reason }) => {
            const category = (book.categoryId && names.get(book.categoryId)) || ''
            const hook = reason || book.blurb || book.synopsis
            return (
              <li key={book.id} className="rec-card">
                <Link to={`/book/${book.id}`} className="rec-cover" aria-label={book.title}>
                  <CoverFull bookId={book.id} title={book.title} color={book.spineColor} />
                </Link>
                <div className="rec-body">
                  <Link to={`/book/${book.id}`} className="rec-title">
                    {book.title}
                  </Link>
                  {book.authors && <span className="row-sub">{book.authors}</span>}
                  <span className="rec-meta">
                    <span className={`rec-note${reason ? ' ai' : ''}`}>{note}</span>
                    {category && (
                      <span className="cat-chip" style={{ '--hue': categoryHue(category) } as CSSProperties}>
                        {category}
                      </span>
                    )}
                    {book.pages ? <span className="muted">{t.common.pages(book.pages)}</span> : null}
                  </span>
                  {hook && <p className={`rec-hook${reason ? ' ai' : ''}`}>{hook}</p>}
                  <button
                    className="btn small primary"
                    onClick={async () => {
                      await repo.takeBook(book.id)
                      navigate('/reading')
                    }}
                  >
                    {t.reading.take}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        {aiOn() && dong.length > 3 && (
          <button className="btn ai-btn" disabled={busy || !aiReady()} onClick={askAi}>
            {busy && <Ring size={18} />}
            {busy ? t.reading.aiBusy : aiPicks.length ? t.reading.aiAgain : t.reading.aiAsk}
          </button>
        )}
        {dong.length > 1 && (
          <Link to="/random" className="btn">
            {t.reading.random}
          </Link>
        )}
        {aiPicks.length > 0 && (
          <button
            className="link-btn"
            onClick={() => {
              clearAiPicks()
              setAi(null)
            }}
          >
            {t.reading.aiClear}
          </button>
        )}
      </div>
      {aiOn() && dong.length > 3 && !aiReady() && (
        <p className="muted rec-ai-hint">
          {t.add.needKey}{' '}
          <Link to="/settings" className="link">
            {t.add.goSettings}
          </Link>
        </p>
      )}
      {aiOn() && dong.length > 3 && !aiPicks.length && <p className="muted rec-ai-hint">{t.reading.aiHint}</p>}
    </div>
  )
}

export function ReadingPage() {
  const books = useLiveQuery(() => repo.listBooks(), [])
  const sessions = useLiveQuery(() => repo.listSessions(), []) ?? []
  const places = useLiveQuery(() => repo.listPlaces(), []) ?? []
  const bookcases = useLiveQuery(() => repo.listBookcases(), []) ?? []
  const [now, setNow] = useState(Date.now())

  const open = useMemo(() => new Map(sessions.filter((s) => s.endedAt === null).map((s) => [s.bookId, s])), [sessions])
  // ทั้งหน้าอัปเดตทุกนาทีพอ (นาฬิกาจับเวลาเดินเองในการ์ดของแต่ละเล่ม)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(id)
  }, [])

  if (!books) return <p className="empty">{t.common.loading}</p>
  const byId = new Map(books.map((b) => [b.id, b]))
  const placeName = (id: string | null) => {
    const p = id ? places.find((x) => x.id === id) : undefined
    return p ? placeLabel(p, bookcases) : t.library.noPlace
  }
  const inHand = books.filter((b) => b.takenAt).sort((a, b) => b.takenAt! - a.takenAt!)
  const s = readingStats(books, sessions, new Date(now))
  const todayRows = sessions.filter((x) => x.endedAt !== null && dayKey(x.endedAt) === dayKey(now))
  const today = todayRows.reduce((n, x) => n + (x.minutes ?? 0), 0)
  const todayPages = todayRows.reduce((n, x) => n + pagesOf(x), 0)
  const readsOf = (id: string) => sessions.filter((x) => x.bookId === id && x.endedAt !== null && x.kind !== 'carry')

  return (
    <div className="reading">
      <div className="page-head">
        <div>
          <h1>{t.reading.title}</h1>
          <p className="muted">
            {today || todayPages ? t.reading.todayRead(todayPages, today ? formatMinutes(today) : '') : t.reading.todayNone}
          </p>
        </div>
      </div>

      {inHand.length === 0 ? (
        <Suggestions books={books} sessions={sessions} />
      ) : (
        inHand.map((b) => (
          <Desk
            key={b.id}
            book={b}
            session={open.get(b.id)}
            reads={readsOf(b.id)}
            from={placeName(b.takenFrom)}
            placeExists={(id) => places.some((p) => p.id === id)}
          />
        ))
      )}

      <WeekStrip sessions={sessions} now={now} />
      <p className="muted month-line">{t.reading.month(s.minutesMonth ? formatMinutes(s.minutesMonth) : '', s.pagesMonth, s.finishedMonth)}</p>

      <section>
        <h2>{t.reading.recent}</h2>
        <SessionList
          sessions={sessions.filter((x) => x.endedAt !== null && x.kind !== 'carry').slice(0, 5)}
          placeName={placeName}
          books={byId}
        />
        <p className="actions">
          {sessions.length > 0 && (
            <Link to="/stats" className="link">
              {t.reading.allStats}
            </Link>
          )}
        </p>
      </section>
    </div>
  )
}
