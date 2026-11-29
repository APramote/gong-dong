import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import { aiOn } from '../lib/ai'
import { findMisplaced } from '../lib/misplaced'
import { ruleAdvice } from '../lib/organize'
import { t } from '../th'

/** จัดระเบียบ: ทางเข้าเดียวของงานจัดหนังสือทุกแบบ แต่ละการ์ดบอกว่าทำอะไรและใช้ AI หรือไม่ */
export function TidyPage() {
  const books = useLiveQuery(() => repo.listBooks(), [])
  const placesLive = useLiveQuery(() => repo.listPlaces(), [])
  const places = placesLive ?? []
  const misplaced = useMemo(() => findMisplaced(books ?? [], places).length, [books, places])
  const sessionsLive = useLiveQuery(() => repo.listSessions(), [])
  const sessions = sessionsLive ?? []
  // ข้อมูลยังมาไม่ครบ: ยังไม่แสดงจำนวน (ไม่บอกว่า "เรียบร้อยดี" ก่อนรู้จริง)
  const ready = Boolean(books && placesLive && sessionsLive)
  const toBox = useMemo(() => ruleAdvice(books ?? [], places, sessions).toBox.length, [books, places, sessions])
  const noCategory = (books ?? []).filter((b) => !b.categoryId).length
  const noPlace = (books ?? []).filter((b) => !b.placeId && !b.takenAt).length
  const ai = aiOn()
  const card = (to: string, title: string, text: string, badge: string, withAi: boolean) => (
    <Link to={to} className="tidy-card">
      <span className="tidy-card-head">
        <strong>{title}</strong>
        {withAi && <span className="ai-mark">{t.tidy.ai}</span>}
      </span>
      <span className="muted">{text}</span>
      {badge && <span className="tidy-badge">{badge}</span>}
    </Link>
  )
  return (
    <>
      <h1>{t.tidy.title}</h1>
      <p className="muted">{t.tidy.lead}</p>
      <div className="tidy-cards">
        {card('/misplaced', t.misplaced.title, t.tidy.misplaced, !ready ? '' : misplaced ? t.tidy.found(misplaced) : t.tidy.clean, false)}
        {card('/boxing', t.boxing.title, t.tidy.boxing, !ready ? '' : toBox ? t.tidy.found(toBox) : t.tidy.clean, false)}
        {ai && card('/organize?do=categories&from=tidy', t.organize.scopeTitle.categories, t.tidy.categories, noCategory ? t.organize.noCategory(noCategory) : '', true)}
        {ai && card('/organize?do=places', t.organize.scopeTitle.places, t.tidy.places, noPlace ? t.organize.unplaced(noPlace) : '', true)}
        {card('/organize', ai ? t.tidy.allTitle : t.organize.rules, ai ? t.tidy.all : t.organize.rulesHint, '', ai)}
      </div>
      {!ai && <p className="muted">{t.ai.off}</p>}
    </>
  )
}
