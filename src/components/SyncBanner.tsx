import { useEffect, useState, useSyncExternalStore } from 'react'
import { getSharedAt, getState, subscribe, syncNow } from '../lib/autosync'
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
  const show = state.needsTap && !hidden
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
  if (state.phase === 'syncing' && !busy)
    return (
      <div className="update-banner info-banner" role="status">
        <Ring value={state.progress && state.progress.total ? state.progress.done / state.progress.total : undefined} />
        <span>{state.progress && state.progress.total ? t.sync.covers(state.progress.done, state.progress.total) : t.sync.syncing}</span>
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
      <button className="btn small" onClick={() => setHidden(true)}>
        {t.common.later}
      </button>
    </div>
  )
}
