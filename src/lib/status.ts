import type { Book, ReadingStatus } from '../db/types'
import { t } from '../th'

/** สถานะที่แสดง: 'reading' แยกเป็น กำลังอ่าน (หยิบออกไป ยังไม่วางคืน) กับ อ่านค้างไว้ (วางคืนแล้ว ยังไม่จบ) */
export type ShownStatus = ReadingStatus | 'paused'
export const STATUS_ORDER: ShownStatus[] = ['dong', 'reading', 'paused', 'done', 'dropped']

type Part = Pick<Book, 'status' | 'takenAt'>
export const shownStatus = (b: Part): ShownStatus => (b.status === 'reading' && !b.takenAt ? 'paused' : b.status)
export const statusName = (s: ShownStatus) => (s === 'paused' ? t.statusPaused : t.status[s])

/** ข้อความสถานะของเล่ม — อ่านค้างไว้บอกหน้าที่คั่นกับจำนวนหน้าด้วย เช่น "อ่านค้างไว้ 35/200" */
export function statusLabel(b: Part & Pick<Book, 'currentPage' | 'pages'>): string {
  const s = shownStatus(b)
  if (s !== 'paused' || !b.currentPage) return statusName(s)
  return `${t.statusPaused} ${b.currentPage}${b.pages ? `/${b.pages}` : ''}`
}
