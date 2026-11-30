import { db } from '../db/db'
import { DEFAULT_GOOGLE_CLIENT_ID, defaultSettings, loadSettings, onSharedChange, saveSettings } from './settings'
import { type SyncStage, isSyncWrite, TABLES, type SyncResult } from './sync'

/**
 * ซิงก์อัตโนมัติ: หลังการเปลี่ยนแปลงครั้งล่าสุด 1 นาที
 * ทำได้เงียบ ๆ เฉพาะตอนที่ยังมีสิทธิ์จาก Google อยู่ (ราว 1 ชั่วโมงหลังเข้าสู่ระบบหรือกดซิงก์)
 * สิทธิ์หมดแล้วแอปขอใหม่เองไม่ได้ (เบราว์เซอร์ให้เปิดหน้าต่างของ Google เฉพาะตอนผู้ใช้กด)
 * จึงแจ้งว่ามีการแก้ไขค้างอยู่ ให้กดซิงก์ครั้งเดียว
 */

/** ซิงก์อัตโนมัติทุก 5 นาทีเมื่อมีการแก้ไขค้างอยู่ */
export const DELAY = 5 * 60_000
const DIRTY = 'gong-dong.dirtyAt'

export interface AutoState {
  phase: 'idle' | 'syncing'
  /** มีการแก้ไขที่ยังไม่ได้ซิงก์ (และเข้าสู่ระบบ Google ไว้) */
  pending: boolean
  /** ลองซิงก์เองแล้วแต่สิทธิ์หมด ต้องให้ผู้ใช้กด */
  needsTap: boolean
  /** ข้อผิดพลาดของการซิงก์อัตโนมัติครั้งล่าสุด (จะลองใหม่เอง) */
  error: unknown
  lastSyncAt: number
  /** อีเมลบัญชี Google ที่เชื่อมไว้ ('' = ยังไม่เข้าสู่ระบบ) */
  account: string
  /** เปิดซิงก์อัตโนมัติอยู่ */
  auto: boolean
  /** เปิดแอปมาแล้วยังไม่ได้รับข้อมูลจากเครื่องอื่น (ไม่มีสิทธิ์ซิงก์เอง ต้องให้ผู้ใช้กด) */
  pull: boolean
  /** ระหว่างซิงก์: รูปที่รับส่งไปแล้ว / ทั้งหมด (ยังไม่ถึงขั้นรูป = null) */
  progress: { stage: SyncStage; done: number; total: number } | null
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // เก็บไม่ได้ก็ยังซิงก์ด้วยมือได้
  }
}

let phase: AutoState['phase'] = 'idle'
let needsTap = false
let needsPull = false
let progress: AutoState['progress'] = null

/** ความคืบหน้าของรอบซิงก์เป็นสัดส่วน 0..1: อ่านจาก Drive → รวมข้อมูล → รับส่งรูป (ส่วนใหญ่ของเวลา) → ส่งขึ้น → การตั้งค่า */
export function syncRatio(p: AutoState['progress']): number {
  if (!p) return 0.03
  const base = { read: 0.08, merge: 0.2, covers: 0.3, write: 0.88, settings: 0.95 }[p.stage]
  return p.stage === 'covers' && p.total ? 0.3 + 0.55 * (p.done / p.total) : base
}
/** ซิงก์ครั้งล่าสุดเก่ากว่านี้ ถือว่าควรรับข้อมูลจากเครื่องอื่นอีกรอบเมื่อเปิดแอป */
const STALE = 9 * 60_000
/** ไฟล์ใน Drive อ่านไม่ได้หรือมาจากแอปรุ่นใหม่กว่า: ลองเองซ้ำก็ไม่หาย หยุดลองเองจนกว่าผู้ใช้จะกดซิงก์สำเร็จหรือเปิดแอปใหม่ */
let blocked = false
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false
let error: unknown = null
let snapshot: AutoState | null = null
const listeners = new Set<() => void>()

function emit() {
  snapshot = null
  for (const l of listeners) l()
}

/** การตั้งค่าที่เกี่ยวกับบัญชีหรือเวลาซิงก์เปลี่ยน ให้ทุกหน้าที่แสดงสถานะอ่านใหม่ */
export const refresh = emit

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getState(): AutoState {
  if (!snapshot) {
    const s = loadSettings()
    const pending = Boolean(s.googleAccount && read(DIRTY))
    // ปิดซิงก์อัตโนมัติ: ไม่ขึ้นแถบเตือนให้กดซิงก์ (ผู้ใช้เลือกซิงก์เอง)
    const pull = Boolean(s.googleAccount) && needsPull && s.autoSync && Date.now() - s.lastSyncAt >= STALE
    snapshot = { phase, pending, pull, needsTap: (pending && needsTap && s.autoSync) || pull, progress, error, lastSyncAt: s.lastSyncAt, account: s.googleAccount, auto: s.autoSync }
  }
  return snapshot
}

let timer: ReturnType<typeof setTimeout> | undefined
/** มีรอบซิงก์อัตโนมัติรออยู่แล้ว (การแก้ไขเพิ่มไม่เลื่อนรอบออกไป จะได้ซิงก์ทุก 5 นาทีจริงแม้แก้ไขต่อเนื่อง) */
let waiting = false
function schedule(delay = DELAY) {
  clearTimeout(timer)
  waiting = true
  timer = setTimeout(() => {
    waiting = false
    void auto()
  }, delay)
}
function unschedule() {
  clearTimeout(timer)
  waiting = false
}

let lastMark = 0
function markDirty() {
  const now = Date.now()
  // เพิ่มหรือลบทีละหลายพันแถวเรียกมาทุกแถว ทำงานจริงไม่เกินสี่ครั้งต่อวินาที
  // ยกเว้นระหว่างซิงก์: ต้องจดทุกครั้ง ไม่อย่างนั้นการแก้ที่มาชิดกันจะถูกนับว่าซิงก์ไปแล้ว
  if (now - lastMark < 250 && phase !== 'syncing' && !running) return
  lastMark = now
  const wasClean = !read(DIRTY)
  write(DIRTY, String(now))
  // รอบถัดไปอยู่ห่างจากการแก้ไขแรกที่ค้าง 5 นาที (ไม่เลื่อนออกทุกครั้งที่แก้)
  retry = 0
  if (loadSettings().autoSync && !waiting) schedule()
  if (wasClean) emit()
}

/** ซิงก์เองถ้ามีของค้างและยังมีสิทธิ์อยู่ ไม่เปิดหน้าต่างใด ๆ */
let retry = 0
async function auto(): Promise<void> {
  if (!getState().pending || !getState().auto || blocked) return
  // มีซิงก์รอบอื่นกำลังทำอยู่: รอบนี้ไม่ทำซ้อน แต่ตั้งรอบถัดไปไว้ การแก้ไขที่เข้ามาระหว่างนั้นจะไม่ค้างโดยไม่มีใครส่ง
  if (phase === 'syncing') return schedule()
  try {
    const r = await syncNow(false)
    retry = 0
    if (r === null) {
      needsTap = true
      emit()
    }
  } catch (e) {
    if ((e as Error)?.message === 'cancelled') return
    error = e
    // สิทธิ์ใช้ไม่ได้แล้ว ต้องให้ผู้ใช้กด ส่วนปัญหาอื่น (เช่น เน็ตหลุด) ลองใหม่เองโดยเว้นช่วงนานขึ้นเรื่อย ๆ
    const msg = (e as Error)?.message
    if ((e as { kind?: string })?.kind === 'auth') needsTap = true
    // ไฟล์ใน Drive อ่านไม่ได้หรือมาจากแอปรุ่นใหม่กว่า: ลองซ้ำก็ไม่หาย ไม่ลองเอง รอผู้ใช้อัปเดตหรือกดเอง
    else if (msg === 'bad-file' || msg === 'newer-file') {
      needsTap = false
      blocked = true
    }
    else schedule(Math.min(DELAY * 2 ** retry++, 10 * DELAY))
    emit()
  }
}

/**
 * เปิดแอปหรือกลับมาที่แอป: รับการแก้ไขจากเครื่องอื่น (เช่น เล่มที่ลบไปจากอีกเครื่อง)
 * ยังมีสิทธิ์อยู่ก็ซิงก์เอง ไม่มีก็ขึ้นแถบให้กดครั้งเดียว
 */
async function catchUp(): Promise<void> {
  const s = loadSettings()
  if (!s.googleAccount || !s.autoSync || blocked || offline() || phase === 'syncing' || Date.now() - s.lastSyncAt < STALE) return
  try {
    if ((await syncNow(false)) === null) {
      needsPull = true
      emit()
    }
  } catch (e) {
    const msg = (e as Error)?.message
    if (msg === 'cancelled') return
    // เน็ตหลุดหรือสิทธิ์ใช้ไม่ได้: ให้ผู้ใช้กดเองเมื่อพร้อม (ไฟล์อ่านไม่ได้หรือมาจากแอปรุ่นใหม่กว่า กดซ้ำก็ไม่หาย แสดงเป็นข้อผิดพลาดแทน)
    if (msg === 'bad-file' || msg === 'newer-file') {
      error = e
      blocked = true
    }
    else needsPull = true
    emit()
  }
}

let running: Promise<SyncResult | null> | null = null
/** เพิ่มขึ้นทุกครั้งที่ออกจากระบบหรือล้างข้อมูล การซิงก์ที่เริ่มก่อนหน้านั้นต้องหยุดและไม่บันทึกอะไร */
let epoch = 0

/**
 * ซิงก์หนึ่งรอบ ใช้ร่วมกันทั้งปุ่มและการซิงก์อัตโนมัติ (ไม่ทำซ้อนกัน)
 * interactive = มาจากการกดปุ่ม เปิดหน้าต่างของ Google ได้ถ้าต้องขอสิทธิ์
 * คืน null เมื่อไม่ใช่การกดปุ่มและไม่มีสิทธิ์เหลือ
 */
export async function syncNow(
  interactive: boolean,
  onProgress?: (done: number, total: number) => void,
): Promise<SyncResult | null> {
  if (running) {
    const joined = await running.catch(() => null)
    // รอบที่กำลังทำอยู่เป็นรอบอัตโนมัติที่ไม่มีสิทธิ์ แต่ครั้งนี้ผู้ใช้กดเอง: ทำใหม่แบบขอสิทธิ์ได้
    if (joined !== null || !interactive) return joined
  }
  const mine = epoch
  const job = (async () => {
    const s = loadSettings()
    const clientId = s.googleClientId || DEFAULT_GOOGLE_CLIENT_ID
    const [drive, { syncAll }] = await Promise.all([import('./drive'), import('./sync')])
    let token = drive.cachedToken(clientId)
    let email = s.googleAccount
    if (!token) {
      if (!interactive) return null
      ;({ token, email } = await drive.connect(clientId, s.googleAccount))
    } else if (!email) {
      // มีสิทธิ์อยู่แต่ยังไม่รู้ว่าเป็นบัญชีไหน (ครั้งก่อนถามบัญชีไม่สำเร็จ)
      email = (await drive.account(token)).email
    }
    if (mine !== epoch) throw new Error('cancelled')
    phase = 'syncing'
    error = null
    emit()
    const dirtyBefore = read(DIRTY)
    const store = drive.driveStore(token)
    const result = await syncAll(
      db,
      store,
      (done, total) => {
        progress = { stage: 'covers', done, total }
        emit()
        onProgress?.(done, total)
      },
      () => mine !== epoch,
      (stage) => {
        progress = { stage, done: 0, total: 0 }
        emit()
      },
    )
    progress = { stage: 'settings', done: 0, total: 0 }
    emit()
    if (mine !== epoch) throw new Error('cancelled')
    // การตั้งค่าที่ใช้ร่วมกัน (AI และ key เป้าการอ่าน): ไฟล์แยกในโฟลเดอร์เดียวกัน
    const { syncShared } = await import('./sharedSettings')
    const shared = await syncShared(store, { load: loadSettings, save: (s) => saveSettings(s, true), defaults: defaultSettings })
    if (mine !== epoch) throw new Error('cancelled')
    if (shared === 'pulled' || shared === 'both') settingsVersion++
    const after = loadSettings()
    Object.assign(result, { shared, hasKey: Boolean(after.provider === 'claude' ? after.claudeKey : after.geminiKey) })
    // ระหว่างซิงก์ไม่มีการแก้ไขเพิ่ม = ไม่มีของค้างแล้ว (ถ้ามี จะซิงก์อีกรอบใน 1 นาที)
    if (read(DIRTY) === dirtyBefore) write(DIRTY, null)
    saveSettings({ ...loadSettings(), googleAccount: email, lastSyncAt: Date.now() })
    needsTap = false
    needsPull = false
    blocked = false
    void import('./aiBackfill').then((m) => m.runAiBackfill())
    return result
  })()
  running = job
  try {
    return await job
  } finally {
    if (running === job) running = null
    phase = 'idle'
    progress = null
    // จบรอบแล้วยังมีการแก้ไขค้าง (แก้ระหว่างซิงก์) และไม่มีรอบถัดไปตั้งไว้: ตั้งให้ ไม่ต้องรอการแก้ไขครั้งหน้า
    if (read(DIRTY) && loadSettings().autoSync && !waiting && !blocked) schedule()
    emit()
  }
}

/** รอให้การซิงก์ที่กำลังทำอยู่ (ถ้ามี) จบก่อน */
export async function idle(): Promise<void> {
  await running?.catch(() => null)
}

/**
 * ออกจากระบบหรือล้างข้อมูล: ยกเลิกการซิงก์ที่ค้างอยู่ รอให้หยุดจริง แล้วล้างสถานะของค้าง
 * ต้องเรียกและรอให้เสร็จ "ก่อน" ลบข้อมูลหรือเปลี่ยนบัญชี ไม่อย่างนั้นการซิงก์ที่ค้างอาจเขียนทับสำเนากลาง
 */
export async function reset(): Promise<void> {
  epoch++
  unschedule()
  await idle()
  unschedule()
  write(DIRTY, null)
  needsTap = false
  needsPull = false
  error = null
  retry = 0
  emit()
}

/** เปิด/ปิดซิงก์อัตโนมัติ เปิดแล้วมีของค้างอยู่ ซิงก์ให้ในไม่กี่วินาที */
export function setAutoSync(on: boolean): void {
  saveSettings({ ...loadSettings(), autoSync: on })
  unschedule()
  if (!on) needsTap = needsPull = false
  else if (read(DIRTY)) schedule(2000)
  emit()
}

/** เพิ่มขึ้นทุกครั้งที่ได้การตั้งค่าใหม่จาก Drive หน้าตั้งค่าใช้ดูว่าต้องอ่านค่าใหม่ */
let settingsVersion = 0
export const getSettingsVersion = () => settingsVersion
/** เวลาที่การตั้งค่าที่ใช้ร่วมกันเปลี่ยนล่าสุด (ทั้งจากเครื่องนี้ แท็บอื่น และที่รับมาจาก Drive) */
export const getSharedAt = () => loadSettings().sharedAt

/** มีการตั้งค่าที่ต้องส่งขึ้น (เช่น เพิ่งเปิดสวิตช์ใช้การตั้งค่าร่วมกัน) */
export const markPending = () => markDirty()

let started = false
/** เริ่มเฝ้าการเปลี่ยนแปลงของข้อมูล เรียกครั้งเดียวตอนเปิดแอป */
export function start(): void {
  if (started) return
  started = true
  // แก้การตั้งค่าที่ใช้ร่วมกัน = มีของต้องส่งขึ้น เหมือนแก้ข้อมูล
  onSharedChange(() => {
    if (loadSettings().syncSettings) markDirty()
  })
  for (const name of [...TABLES, 'covers'] as const) {
    const table = db.table(name)
    // การเขียนของตัวซิงก์เอง (ข้อมูลที่รับมาจาก Drive) ไม่นับเป็นการแก้ไขของผู้ใช้
    table.hook('creating', (_key, _obj, tx) => {
      if (!isSyncWrite(tx)) markDirty()
    })
    table.hook('deleting', (_key, _obj, tx) => {
      if (!isSyncWrite(tx)) markDirty()
    })
    table.hook('updating', (mods, _key, _obj, tx) => {
      // รูปย่อเป็นของในเครื่อง ไม่ซิงก์ ไม่นับเป็นการแก้ไข
      const keys = Object.keys(mods)
      if (isSyncWrite(tx) || (keys.length && keys.every((k) => k === 'thumb'))) return
      markDirty()
    })
  }
  // ปิดหรือสลับออกจากแอปก่อนครบ 1 นาที: ซิงก์ทันทีถ้ายังมีสิทธิ์
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void auto()
    else void catchUp()
  })
  // เน็ตกลับมา ลองซิงก์ของที่ค้าง
  window.addEventListener('online', () => {
    if (read(DIRTY) && loadSettings().autoSync) schedule(2000)
    else void catchUp()
  })
  // อีกแท็บหนึ่งแก้ไขหรือซิงก์ไป สถานะในแท็บนี้ต้องตามทัน
  window.addEventListener('storage', emit)
  // มีของค้างจากครั้งก่อน: ลองหลังเปิดแอปสักครู่ (ไม่มีสิทธิ์ก็จะขึ้นแถบให้กด)
  if (read(DIRTY) && loadSettings().autoSync) schedule(4000)
  // เปิดแอปมาใหม่: รับข้อมูลจากเครื่องอื่น
  setTimeout(() => void catchUp(), 1500)
  // ระหว่างเปิดแอปค้างไว้: ทุก 5 นาทีดูว่าถึงเวลารับข้อมูลจากเครื่องอื่นหรือยัง (ทำเฉพาะตอนแอปอยู่หน้าจอ)
  setInterval(() => {
    if (document.visibilityState === 'visible') void catchUp()
  }, DELAY)
}
