import type { Book } from '../db/types'
import { isbnKey } from './picks'

const KEY = 'gong-dong.notDup'

/** คู่เล่มที่ผู้ใช้บอกว่าไม่ซ้ำ: id สองเล่มเรียงแล้วต่อกัน */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

/** คู่ที่ผู้ใช้บอกว่ามีหลายเล่มจริง (จำในเครื่องนี้) */
export function loadIgnored(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** จำว่าทุกคู่ในกลุ่มนี้ไม่ซ้ำกัน (จำเป็นคู่ กลุ่มที่มีเล่มใหม่เข้ามาทีหลังจึงไม่ทำให้คำตอบเดิมหาย) */
export function ignoreGroup(group: Pick<Book, 'id'>[]): void {
  const next = loadIgnored()
  for (let x = 0; x < group.length; x++) for (let y = x + 1; y < group.length; y++) next.add(pairKey(group[x].id, group[y].id))
  try {
    localStorage.setItem(KEY, JSON.stringify([...next].slice(-5000)))
  } catch {
    // เก็บไม่ได้ (พื้นที่เต็ม) กลุ่มนี้จะกลับมาแสดงอีก ไม่เสียข้อมูล
  }
}

/**
 * กุญแจชื่อสำหรับหาเล่มซ้ำ: ไม่สนตัวพิมพ์ ช่องว่าง และเครื่องหมายวรรคตอนทั่วไป
 * เข้มกว่าการค้นหา: ต้องตรงกันทั้งชื่อ (ภาคต่อหรือ "ฉบับ..." ไม่นับ) และสัญลักษณ์อย่าง + # ยังอยู่ ("C" กับ "C++" เป็นคนละเล่ม)
 */
export const dupTitleKey = (s: string) => s.toLowerCase().replace(/[\s.,:;!?'"“”‘’()[\]{}\-–—_/\\]+/g, '')

interface Keyed {
  book: Book
  isbn: string
  title: string
  author: string
}

/**
 * สองเล่มนี้น่าจะเป็นเล่มเดียวกัน: ISBN ตรงกัน หรือชื่อเรื่องตรงกันทั้งชื่อและผู้แต่งไม่ขัดกัน
 * ไม่นับเมื่อ ISBN ต่างกัน (คนละฉบับพิมพ์) อยู่คนละชุด หรือเลขเล่มในชุดต่างกัน
 */
function same(a: Keyed, b: Keyed): boolean {
  if (a.book.seriesNo && b.book.seriesNo && a.book.seriesNo !== b.book.seriesNo) return false
  if (a.book.seriesId && b.book.seriesId && a.book.seriesId !== b.book.seriesId) return false
  if (a.isbn && b.isbn) return a.isbn === b.isbn
  if (!a.title || a.title !== b.title) return false
  return !a.author || !b.author || a.author === b.author
}

/** จำนวนข้อมูลที่เล่มนี้มี ใช้เลือกเล่มที่ควรเก็บไว้ */
export function richness(b: Book): number {
  const filled = [
    b.authors, b.publisher, b.year, b.pages, b.isbn, b.categoryId, b.synopsis, b.blurb, b.reviewSummary, b.placeId, b.seriesId, b.note, b.rating,
    b.edition, b.condition, b.price, b.boughtAt, b.boughtFrom, b.signed, b.currentPage, b.finishedAt,
  ]
  return (
    filled.filter(Boolean).length +
    (b.tags.length ? 1 : 0) +
    // เล่มที่เริ่มอ่านแล้วหรืออยู่ในมือมีประวัติ ควรเป็นเล่มที่เก็บ
    (b.status !== 'dong' ? 3 : 0) +
    (b.takenAt ? 5 : 0)
  )
}

/** เล่มที่ควรเก็บของกลุ่ม: ข้อมูลมากที่สุด เท่ากันเลือกเล่มที่เพิ่มก่อน */
export const bestOf = (group: Book[]): Book => [...group].sort((a, b) => richness(b) - richness(a) || a.createdAt - b.createdAt)[0]

/**
 * กลุ่มหนังสือที่น่าจะซ้ำกัน (กลุ่มละ 2 เล่มขึ้นไป)
 * ทุกเล่มในกลุ่มต้องเข้าเกณฑ์ซ้ำกับ "ทุกเล่ม" ในกลุ่ม (ไม่ต่อกันเป็นลูกโซ่: ก ซ้ำ ข และ ข ซ้ำ ค ไม่ได้แปลว่า ก ซ้ำ ค)
 * คู่ที่ผู้ใช้บอกว่าไม่ซ้ำจะไม่อยู่กลุ่มเดียวกัน
 */
export function duplicateGroups(books: Book[], ignored: Set<string> = new Set()): Book[][] {
  const rows: Keyed[] = [...books]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((book) => ({ book, isbn: isbnKey(book.isbn), title: dupTitleKey(book.title), author: dupTitleKey(book.authors) }))
  const ok = (a: Keyed, b: Keyed) => same(a, b) && !ignored.has(pairKey(a.book.id, b.book.id))
  // กลุ่มที่มีโอกาสรับเล่มนี้: ค้นจาก ISBN หรือชื่อเรื่องเดียวกัน (ไม่ต้องเทียบกับทั้งคลัง)
  const groups: Keyed[][] = []
  const byKey = new Map<string, Keyed[][]>()
  for (const r of rows) {
    const keys = [r.isbn && `i:${r.isbn}`, r.title && `t:${r.title}`].filter((k): k is string => Boolean(k))
    if (!keys.length) continue
    const candidates = new Set(keys.flatMap((k) => byKey.get(k) ?? []))
    let home = [...candidates].find((g) => g.every((m) => ok(m, r)))
    if (home) home.push(r)
    else groups.push((home = [r]))
    for (const k of keys) {
      const list = byKey.get(k)
      if (!list) byKey.set(k, [home])
      else if (!list.includes(home)) list.push(home)
    }
  }
  return groups
    .filter((g) => g.length > 1)
    .map((g) => g.map((k) => k.book))
    .sort((a, b) => a[0].title.localeCompare(b[0].title, 'th'))
}
