import type { Book, Place } from '../db/types'

/** หนังสือที่น่าจะเก็บผิดที่ พร้อมที่เก็บที่แนะนำ */
export interface Misplaced {
  book: Book
  /** ที่เก็บปัจจุบัน */
  from: string
  /** ที่เก็บที่แนะนำ */
  to: string
  /** เหตุผล: เล่มในชุดเดียวกันอยู่ที่นั่น หรือหมวดเดียวกันส่วนใหญ่อยู่ที่นั่น */
  why: 'series' | 'category'
  /** จำนวนเล่มของชุดหรือหมวดเดียวกันในที่ที่แนะนำ */
  there: number
  /** จำนวนเล่มของชุดหรือหมวดเดียวกันในที่ปัจจุบัน (รวมเล่มนี้) */
  here: number
}

const bump = (m: Map<string, Map<string, number>>, key: string, place: string) => {
  const row = m.get(key) ?? new Map<string, number>()
  row.set(place, (row.get(place) ?? 0) + 1)
  m.set(key, row)
}
const top = (row: Map<string, number> | undefined): [string, number] => [...(row ?? [])].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? ['', 0]

/**
 * หาเล่มที่เก็บผิดที่ จากการวางจริงของผู้ใช้เอง (ไม่ใช้ AI):
 * - ชุดเดียวกัน: เล่มส่วนใหญ่ของชุดอยู่อีกที่หนึ่ง → ควรไปอยู่กับชุด
 * - หมวดเดียวกัน: "บ้าน" ของหมวดคือที่เก็บที่มีหมวดนั้นมากที่สุด เล่มที่อยู่นอกบ้าน ในที่ที่หมวดนั้นเป็นส่วนน้อย → ควรกลับบ้าน
 * ดูเฉพาะชั้นและลิ้นชัก: กล่อง (ตั้งใจเก็บ) กอง และเล่มในมือ ไม่นับ และไม่เป็นปลายทาง
 */
export function findMisplaced(books: Book[], places: Place[]): Misplaced[] {
  const shelf = new Set(places.filter((p) => p.kind === 'shelf' || p.kind === 'drawer').map((p) => p.id))
  const onShelf = books.filter((b) => !b.takenAt && b.placeId && shelf.has(b.placeId))
  const bySeries = new Map<string, Map<string, number>>()
  const byCat = new Map<string, Map<string, number>>()
  const total = new Map<string, number>()
  /** จำนวนเล่มของแต่ละหมวดในแต่ละที่เก็บ: ที่เก็บ → หมวด → จำนวน */
  const inPlace = new Map<string, Map<string, number>>()
  for (const b of onShelf) {
    const p = b.placeId!
    total.set(p, (total.get(p) ?? 0) + 1)
    if (b.seriesId) bump(bySeries, b.seriesId, p)
    if (b.categoryId) {
      bump(byCat, b.categoryId, p)
      bump(inPlace, p, b.categoryId)
    }
  }
  const out: Misplaced[] = []
  for (const b of onShelf) {
    const from = b.placeId!
    // ชุด: มีที่ที่เล่มของชุดอยู่มากกว่าที่นี่ชัดเจน
    if (b.seriesId) {
      const row = bySeries.get(b.seriesId)
      const [to, there] = top(row)
      const here = row?.get(from) ?? 0
      if (to !== from && there > here) {
        out.push({ book: b, from, to, why: 'series', there, here })
        continue
      }
      // อยู่กับชุดของตัวเองแล้ว (ที่ที่ชุดอยู่มากที่สุด): ไม่แนะนำย้ายตามหมวด จะได้ไม่แยกชุด
      if (to === from && there > 1) continue
    }
    if (!b.categoryId) continue
    const row = byCat.get(b.categoryId)
    const [to, there] = top(row)
    const here = row?.get(from) ?? 0
    if (!to || to === from) continue
    // บ้านของหมวดต้องชัด: มีอย่างน้อย 3 เล่ม และมากกว่าที่นี่อย่างน้อยเท่าตัว
    if (there < 3 || there < here * 2) continue
    // ที่นี่หมวดนี้ต้องเป็นส่วนน้อย (ไม่ใช่หมวดหลักของชั้น และไม่เกินหนึ่งในสามของชั้น)
    const [mainCat] = top(inPlace.get(from))
    if (mainCat === b.categoryId || here * 3 > (total.get(from) ?? 0)) continue
    out.push({ book: b, from, to, why: 'category', there, here })
  }
  return out
}
