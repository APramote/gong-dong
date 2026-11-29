import { useEffect, useState, useSyncExternalStore } from 'react'
import { getSharedAt, getState, subscribe, syncNow, syncRatio } from '../lib/autosync'
import { syncErrorText } from '../lib/syncError'
import { t } from '../th'
import { Ring } from './Ring'

/**
 * เลขรุ่นของการตั้งค่าที่ใช้ร่วมกัน: เปลี่ยนเมื่อซิงก์แล้วได้ค่าใหม่ หรือแท็บอื่นแก้/ซิงก์ไป
 * หน้าที่อ่านการตั้งค่าไว้ตอนเปิด ใช้เลขนี้เป็นสัญญาณอ่านใหม่ จะได้เห็นผลทันทีโดยไม่ต้องเปิดหน้าใหม่
 */
export const useSettingsVersion = () => useSyncExternalStore(subscribe, getSharedAt)

/** สถานะซิงก์อัตโนมัติ ใช้ได้จากทุกหน้า */
export const useAutoSync = () => useSyncExternalStore(subscribe, getState)

/**
 * แถบเตือนเมื่อมีการแก้ไขที่ยังไม่ได้ซิงก์และแอปซิงก์เองไม่ได้ (สิทธิ์จาก Google หมดอายุ)
 * กดครั้งเดียวเพื่อซิงก์ หลังจากนั้นแอปกลับมาซิงก์เองได้อีกราวหนึ่งชั่วโมง
 */
export function SyncBanner() {
  const state = useAutoSync()
  const [hidden, setHidden] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // แถบเต็มขึ้นเฉพาะเมื่อมีการแก้ไขค้างส่งและแอปซิงก์เองไม่ได้ ส่วน "รับข้อมูลจากเครื่องอื่น" อยู่ที่ปุ่มสถานะมุมบน (SyncChip)
  const show = ((state.needsTap && state.pending) || Boolean(error)) && !hidden
  // ซิงก์สำเร็จแล้ว (จากปุ่มไหนก็ตาม): ข้อผิดพลาดเก่าไม่ต้องค้างอยู่
  useEffect(() => setError(''), [state.lastSyncAt])
  // ปุ่มสถานะมุมบนซิงก์ไม่สำเร็จ: แสดงเหตุผลที่แถบนี้ พร้อมปุ่มลองใหม่
  useEffect(() => {
    const onError = (e: Event) => {
      setHidden(false)
      setError(String((e as CustomEvent).detail ?? ''))
    }
    window.addEventListener(CHIP_ERROR, onError)
    return () => window.removeEventListener(CHIP_ERROR, onError)
  }, [])
  // ซ่อนไว้แล้วแต่มีของค้างรอบใหม่ (ซิงก์สำเร็จไปแล้วครั้งหนึ่ง) ให้แถบกลับมาได้
  // เหตุผลของแถบ: รับข้อมูลจากเครื่องอื่น หรือมีการแก้ไขค้างส่ง — กด "ภายหลัง" กับเหตุผลหนึ่ง ไม่ซ่อนอีกเหตุผลหนึ่ง
  const reason = !state.needsTap ? '' : state.pending ? 'pending' : 'pull'
  useEffect(() => {
    setHidden(false)
    // ข้อผิดพลาดของรอบก่อนไม่ค้างมาแสดงกับแถบรอบใหม่
    if (!reason) setError('')
  }, [reason])
  // เตรียมหน้าต่างเข้าสู่ระบบไว้ก่อน กดปุ่มแล้วเปิดได้ทันที
  useEffect(() => {
    if (show) void import('../lib/drive').then((m) => m.preload())
  }, [show])
  // ซิงก์เบื้องหลัง (ไม่ได้กดจากแถบนี้): แถบสถานะพร้อมความคืบหน้า หายเองเมื่อเสร็จ
  const ratio = syncRatio(state.progress)
  if (state.phase === 'syncing' && !busy)
    return (
      <div className="update-banner info-banner" role="status">
        <Ring value={ratio} />
        <span>
          {t.sync.stage[state.progress?.stage ?? 'read']}
          {state.progress?.stage === 'covers' && state.progress.total ? ` ${state.progress.done}/${state.progress.total}` : ''}
          <span className="muted"> · {Math.round(ratio * 100)}%</span>
        </span>
        <span className="sync-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)} aria-label={t.sync.syncing}>
          <span style={{ width: `${Math.round(ratio * 100)}%` }} />
        </span>
      </div>
    )
  if (!show) return null
  return (
    <div className="update-banner" role="status">
      <span>{error || (state.pull && !state.pending ? t.sync.pullBanner : t.sync.pendingBanner)}</span>
      <button
        className="btn small primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            await syncNow(true)
          } catch (e) {
            setError(syncErrorText(e))
          }
          setBusy(false)
        }}
      >
        {busy && <Ring size={18} />}
        {busy ? t.sync.syncing : t.sync.syncNow}
      </button>
      <button
        className="btn small"
        onClick={() => {
          setHidden(true)
          setError('')
        }}
      >
        {t.common.later}
      </button>
    </div>
  )
}

const CHIP_ERROR = 'gong-dong-sync-error'

/**
 * ปุ่มสถานะซิงก์ที่มุมบน (เห็นเมื่อเข้าสู่ระบบ Google แล้ว): แตะเพื่อซิงก์
 * มีจุดเมื่อควรรับข้อมูลจากเครื่องอื่นหรือมีการแก้ไขค้างส่ง ระหว่างซิงก์เป็นวงแหวน
 */
export function SyncChip() {
  const state = useAutoSync()
  const [busy, setBusy] = useState(false)
  if (!state.account) return null
  const working = busy || state.phase === 'syncing'
  const label = working ? t.sync.syncing : state.pending ? t.sync.chipPending : state.pull ? t.sync.chipPull : t.sync.syncNow
  return (
    <button
      className="icon-link sync-chip"
      aria-label={label}
      title={label}
      disabled={working}
      onClick={async () => {
        setBusy(true)
        try {
          await syncNow(true)
        } catch (e) {
          window.dispatchEvent(new CustomEvent(CHIP_ERROR, { detail: syncErrorText(e) }))
        }
        setBusy(false)
      }}
    >
      {working ? (
        <Ring size={20} />
      ) : (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6" />
          <path d="M18 3v4h-4M6 21v-4h4" />
        </svg>
      )}
      {!working && (state.pull || state.pending) && <span className="dot" aria-hidden />}
      {!working && state.pull && !state.pending && <span className="sync-chip-text">{t.sync.chipShort}</span>}
    </button>
  )
}
