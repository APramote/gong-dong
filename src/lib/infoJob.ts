import { repo } from '../db/repo'
import type { Book } from '../db/types'
import { enrich } from './ai'
import { aiErrorText } from './aiError'
import { AiError } from './aiCommon'
import { makeCover } from './aiCover'
import { normalizeIsbn } from './isbn'
import { t } from '../th'

/** เล่มที่ยังขาดข้อมูลสำคัญ (เล่มที่ครบแล้วข้ามไป ไม่เปลืองโควตา AI) */
export const needsInfo = (b: Book) => !b.authors || !b.publisher || !b.year || !b.pages || !b.synopsis

/**
 * เล่มที่หาไปแล้วเมื่อไม่นาน: AI หาได้ไม่ครบทุกช่องก็ไม่ถามซ้ำทุกรอบ
 * จดไว้ที่ตัวหนังสือ (infoCheckedAt ซิงก์ข้ามเครื่อง แก้อย่างอื่นของเล่มก็ไม่ลืม แก้ชื่อเรื่องจึงหาใหม่ได้)
 * ส่วนที่จำในเครื่องนี้เป็นของรุ่นก่อน ยังอ่านไว้ให้เล่มที่เคยหาไปแล้วไม่ถูกถามซ้ำ
 */
const CHECKED_KEY = 'gong-dong.infoChecked'
export const CHECK_DAYS = 90
export function loadChecked(): Record<string, number> {
  try {
    const o = JSON.parse(localStorage.getItem(CHECKED_KEY) ?? '{}')
    return o && typeof o === 'object' ? o : {}
  } catch {
    return {}
  }
}
function markChecked(id: string) {
  try {
    const all = loadChecked()
    const cutoff = Date.now() - CHECK_DAYS * 86400000
    for (const k of Object.keys(all)) if (all[k] < cutoff) delete all[k]
    all[id] = Date.now()
    localStorage.setItem(CHECKED_KEY, JSON.stringify(all))
  } catch {
    // จำไม่ได้ก็แค่หาซ้ำได้
  }
}
export const recentlyChecked = (b: Book, checked: Record<string, number>) => {
  const cutoff = Date.now() - CHECK_DAYS * 86400000
  if ((b.infoCheckedAt ?? 0) > cutoff) return true
  const at = checked[b.id]
  return Boolean(at && at > cutoff && b.updatedAt <= at + 5000)
}

/**
 * งานหาข้อมูลหลายเล่ม ทำงานเบื้องหลัง: ไม่ผูกกับหน้าใดหน้าหนึ่ง ผู้ใช้ไปหน้าอื่นได้ระหว่างรอ
 * แถบด้านบนของแอปแสดงความคืบหน้า (เหมือนการซิงก์) หยุดได้ทุกเมื่อ เล่มที่ทำไปแล้วบันทึกไว้แล้ว
 * ปิดหรือโหลดแอปใหม่ งานจะหยุด เลือกเล่มแล้วกดอีกครั้งเพื่อทำต่อได้ (เล่มที่หาไปแล้วถูกข้าม)
 */
export interface InfoState {
  running: boolean
  done: number
  total: number
  /** ชื่อเล่มที่กำลังหา */
  current: string
  /** กำลังรอโควตารายนาที: เหลืออีกกี่วินาที */
  wait: number
  /** กดหยุดแล้ว กำลังรอเล่มที่ค้างอยู่ให้จบ */
  stopping: boolean
  /** ข้อความสรุปของรอบล่าสุด แสดงจนกว่าผู้ใช้จะปิด */
  result: string
}

let state: InfoState = { running: false, done: 0, total: 0, current: '', wait: 0, stopping: false, result: '' }
const listeners = new Set<() => void>()
const set = (patch: Partial<InfoState>) => {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}
export const subscribeInfo = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getInfoState = () => state
export const stopInfo = () => {
  if (state.running) set({ stopping: true })
}
export const clearInfoResult = () => set({ result: '' })

/** สัญญาณภายใน: ผู้ใช้กดหยุดระหว่างรอโควตา (ไม่นับว่าพลาด) */
const STOPPED = Symbol('stopped')

/** เริ่มหาข้อมูลของเล่มในรายการ (ทีละเล่ม บันทึกทันที เติมเฉพาะช่องที่ว่าง) — มีงานทำอยู่แล้วไม่เริ่มซ้อน */
export function startInfo(ids: string[]): boolean {
  if (state.running || !ids.length) return false
  set({ running: true, done: 0, total: ids.length, current: '', wait: 0, stopping: false, result: '' })
  void run(ids)
  return true
}

async function run(ids: string[]) {
  let filled = 0
  let nothing = 0
  let missing = 0
  let failed = 0
  let errorsInRow = 0
  let lastError: unknown = null
  let done = 0
  const stopped = () => state.stopping
  /** รอแบบหยุดได้ นับถอยหลังให้เห็น */
  const pause = async (seconds: number) => {
    for (let s = seconds; s > 0 && !stopped(); s--) {
      set({ wait: s })
      await new Promise((z) => setTimeout(z, 1000))
    }
    set({ wait: 0 })
  }
  /** ถามทีละเล่ม: ติดโควตารายนาที รอจนครบเวลาแล้วลองเล่มเดิมใหม่ (สูงสุด 3 ครั้ง) ไม่นับว่าพลาด */
  const ask = async (b: Book) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await enrich(b)
      } catch (e) {
        const perMinute = e instanceof AiError && e.kind === 'quota' && e.quota?.period === 'minute'
        if (stopped()) return STOPPED
        if (!perMinute || attempt >= 2) throw e
        await pause(Math.min(90, Math.max(10, Math.ceil(e.quota?.retrySeconds ?? 30))))
        if (stopped()) return STOPPED
      }
    }
  }
  try {
    for (const id of ids) {
      if (stopped()) break
      // อ่านเล่มล่าสุดก่อนถาม: ระหว่างรอ ผู้ใช้อาจลบหรือแก้เล่มนี้ไปแล้ว (เล่มที่ลบไปแล้วข้าม)
      const b = await repo.getBook(id)
      if (!b) {
        set({ done: ++done })
        continue
      }
      // ผู้ใช้กรอกข้อมูลครบเองไปแล้วระหว่างรอคิว: ไม่ต้องถาม AI
      if (!needsInfo(b)) {
        set({ done: ++done })
        continue
      }
      set({ current: b.title })
      try {
        const r = await ask(b)
        if (r === STOPPED) break
        // อ่านเล่มอีกครั้งหลังรอ AI: ถูกลบไปแล้วข้าม ชื่อเรื่องหรือผู้แต่งถูกแก้ระหว่างรอ ผลที่ได้เป็นของชื่อเดิม ไม่นำมาใช้ (รอบหน้าหาใหม่)
        const cur = await repo.getBook(id)
        if (!cur || cur.title !== b.title || cur.authors !== b.authors) {
          set({ done: ++done })
          continue
        }
        if (!r.found) missing++
        else {
          const { found: _f, isbn, ...rest } = r
          // เล่มที่ยังไม่มีรูปปก: สร้างปกจำลอง (มีแถบกำกับ AI ในรูป) วาดก่อนแล้วค่อยตรวจอีกครั้งว่ายังไม่มีปก จะได้ไม่ทับปกที่เพิ่งเข้ามา
          let coverAi = false
          if (!(await repo.getCover(id))) {
            try {
              const drawn = await makeCover(cur.title, cur.authors || rest.authors, rest.coverColor)
              if ((await repo.getBook(id)) && !(await repo.getCover(id))) await repo.setCover(id, drawn)
              else throw new Error('skip')
              coverAi = true
            } catch {
              // วาดปกไม่ได้ ข้ามไป ข้อมูลอื่นยังเติมได้
            }
          }
          const n = await repo.fillBook(id, { ...rest, isbn: normalizeIsbn(isbn) ?? '', coverAi })
          if (n) filled++
          else nothing++
        }
        // จำว่าหาเล่มนี้แล้วหลังบันทึกสำเร็จเท่านั้น (บันทึกพลาดจะได้ลองใหม่รอบหน้า)
        await repo.markInfoChecked(id, r.found)
        markChecked(id)
        errorsInRow = 0
      } catch (e) {
        failed++
        lastError = e
        // พลาดติดกันสองเล่ม (เช่น โควตาหมด ไม่มีเน็ต key ใช้ไม่ได้) หยุดก่อน ไม่ลองต่อทั้งกอง
        if (++errorsInRow >= 2) {
          done++
          break
        }
      }
      // นับว่าทำเล่มนี้แล้ว (สำเร็จ ไม่พบ หรือพลาด) — เล่มที่กดหยุดกลางทางไม่นับ
      set({ done: ++done })
    }
  } catch (e) {
    lastError = e
    failed++
  }
  const left = ids.length - done
  set({
    running: false,
    stopping: false,
    wait: 0,
    current: '',
    done,
    result: [t.info.result(filled, nothing, missing, failed), left ? t.info.left(left) : '', lastError && failed ? aiErrorText(lastError) : '']
      .filter(Boolean)
      .join('\n'),
  })
}

// ปิดหรือโหลดแอปใหม่ระหว่างที่งานยังทำอยู่: เตือนก่อน (งานจะหยุด)
if (typeof window !== 'undefined')
  window.addEventListener('beforeunload', (e) => {
    if (state.running) e.preventDefault()
  })
