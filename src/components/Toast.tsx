import { useSyncExternalStore } from 'react'
import { t } from '../th'

/** ข้อความแจ้งผลสั้น ๆ ที่ล่างจอ พร้อมปุ่ม "เลิกทำ" สำหรับงานที่ย้อนได้ (หายเองใน 10 วินาที) */
interface ToastState {
  text: string
  undo?: () => void | Promise<void>
}
let current: ToastState | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function showToast(text: string, undo?: ToastState['undo']): void {
  clearTimeout(timer)
  current = { text, undo }
  timer = setTimeout(hideToast, 10_000)
  emit()
}
export function hideToast(): void {
  clearTimeout(timer)
  current = null
  emit()
}

export function Toast() {
  const toast = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
  if (!toast) return null
  return (
    <div className="toast" role="status">
      <span>{toast.text}</span>
      {toast.undo && (
        <button
          className="btn small"
          onClick={async () => {
            const undo = toast.undo
            hideToast()
            await undo?.()
          }}
        >
          {t.common.undo}
        </button>
      )}
      <button className="link-btn" aria-label={t.book.zoomClose} onClick={hideToast}>
        ×
      </button>
    </div>
  )
}

/** ย้ายหนังสือกลับที่เดิม (ต่อท้ายที่เก็บเดิม) จากตำแหน่งที่จดไว้ก่อนย้าย */
export function undoMoves(before: { id: string; placeId: string | null }[], move: (ids: string[], placeId: string | null) => Promise<number>) {
  return async () => {
    const byPlace = new Map<string | null, string[]>()
    for (const b of before) byPlace.set(b.placeId, [...(byPlace.get(b.placeId) ?? []), b.id])
    let n = 0
    try {
      for (const [placeId, ids] of byPlace) n += await move(ids, placeId)
    } catch {
      // ย้ายกลับไม่ครบ: บอกจำนวนที่ทำได้
    }
    showToast(n ? t.common.undone(n) : t.common.undoFailed)
  }
}
