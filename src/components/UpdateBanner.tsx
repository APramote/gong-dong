import { useEffect, useState } from 'react'
import { registerSW } from 'virtual:pwa-register'
import { t } from '../th'

let update: ((reload?: boolean) => Promise<void>) | null = null
let notify: (() => void) | null = null
let pending = false

// ลงทะเบียน service worker ครั้งเดียว: มีเวอร์ชันใหม่ให้ผู้ใช้กดอัปเดตเอง
// (ไม่โหลดหน้าใหม่อัตโนมัติ กันข้อมูลที่กำลังกรอกหาย)
update = registerSW({
  onNeedRefresh() {
    pending = true
    notify?.()
  },
})

export function UpdateBanner() {
  const [show, setShow] = useState(pending)
  useEffect(() => {
    notify = () => setShow(true)
    return () => {
      notify = null
    }
  }, [])
  if (!show) return null
  return (
    <div className="update-banner" role="status">
      <span>{t.common.updateReady}</span>
      <button className="btn small primary" onClick={() => update?.(true)}>
        {t.common.update}
      </button>
      <button className="btn small" onClick={() => setShow(false)}>
        {t.common.later}
      </button>
    </div>
  )
}

/**
 * อัปเดตเป็นรุ่นล่าสุดตอนนี้ (จากหน้าตั้งค่า): ให้ service worker ตรวจหารุ่นใหม่ รอจนพร้อมแล้วสลับและโหลดหน้าใหม่
 * ถ้าไม่มี service worker หรือรอแล้วไม่พร้อม โหลดหน้าใหม่ตรง ๆ
 */
export async function updateNow(): Promise<void> {
  if (pending) return update?.(true)
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    if (!reg) return location.reload()
    await reg.update()
    for (let i = 0; i < 30; i++) {
      if (pending) return update?.(true)
      await new Promise((z) => setTimeout(z, 500))
    }
  } catch {
    // ตรวจไม่ได้: โหลดหน้าใหม่แทน
  }
  location.reload()
}
