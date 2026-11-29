import { useSyncExternalStore } from 'react'
import { liveQuery } from 'dexie'
import { repo } from '../db/repo'

/**
 * ชื่อหมวดทั้งหมด (id → ชื่อ) ใช้ร่วมกันทั้งแอป: อ่านจากฐานข้อมูลครั้งเดียวและตามการเปลี่ยนแปลงเอง
 * แถวหนังสือทุกรายการใช้แสดงป้ายหมวด โดยแต่ละหน้าไม่ต้องอ่านหมวดเอง
 */
let names = new Map<string, string>()
const listeners = new Set<() => void>()
let started = false
function start() {
  if (started) return
  started = true
  liveQuery(() => repo.listCategories()).subscribe({
    next: (rows) => {
      names = new Map(rows.map((c) => [c.id, c.name]))
      listeners.forEach((l) => l())
    },
    error: () => {
      // อ่านไม่ได้: แถวหนังสือแสดงโดยไม่มีป้ายหมวด
    },
  })
}
const subscribe = (l: () => void) => {
  start()
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useCategoryNames = () => useSyncExternalStore(subscribe, () => names)
