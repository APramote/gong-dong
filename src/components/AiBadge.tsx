import { t } from '../th'

/** ป้ายเล็ก ๆ กำกับสิ่งที่ AI สร้างขึ้นเอง (ไม่ใช่ข้อมูลที่ค้นเจอ) */
export function AiBadge() {
  return (
    <span className="ai-badge" title={t.book.aiBadgeHint}>
      {t.book.aiBadge}
    </span>
  )
}

/** เล่มที่ AI เคยเติมข้อมูลให้ (ค้นเจอหรือแต่งเองก็นับ) */
export const aiFilled = (b: { aiFilled?: boolean; aiFields?: unknown[] }) => Boolean(b.aiFilled || b.aiFields?.length)

/** เครื่องหมายประกายเล็ก ๆ: AI เติมข้อมูลให้เล่มนี้ (ต่างจากป้าย AI ที่กำกับข้อความที่ AI แต่งเอง) */
export function AiFilledMark() {
  return (
    <span className="ai-filled" role="img" aria-label={t.book.aiFilledMark} title={t.book.aiFilledMark}>
      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
        <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" fill="currentColor" />
        <path d="M18.5 14l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z" fill="currentColor" />
      </svg>
    </span>
  )
}
