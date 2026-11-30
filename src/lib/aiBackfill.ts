import { repo } from '../db/repo'
import { loadChecked } from './infoJob'

const KEY = 'gong-dong.aiFilledBackfill'

/**
 * ครั้งเดียวต่อเครื่อง: ติดเครื่องหมายให้เล่มที่ AI เติมข้อมูลไว้ก่อนมีเครื่องหมายนี้
 * เครื่องที่เชื่อม Drive เรียกหลังซิงก์สำเร็จ (ข้อมูลในเครื่องเป็นปัจจุบันก่อน จึงไม่ทับการแก้ไขที่ใหม่กว่าจากเครื่องอื่น)
 */
export async function runAiBackfill(): Promise<void> {
  try {
    if (localStorage.getItem(KEY)) return
    localStorage.setItem(KEY, '1')
    await repo.backfillAiFilled(loadChecked())
  } catch {
    // ทำไม่ได้ก็ไม่เป็นไร เล่มที่ AI เติมหลังจากนี้ยังได้เครื่องหมาย
  }
}
