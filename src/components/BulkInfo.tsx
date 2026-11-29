import { useSyncExternalStore } from 'react'
import type { Book } from '../db/types'
import { clearInfoResult, getInfoState, loadChecked, needsInfo, recentlyChecked, startInfo, stopInfo, subscribeInfo } from '../lib/infoJob'
import { t } from '../th'
import { Ring } from './Ring'

export { needsInfo }

/** สถานะงานหาข้อมูลเบื้องหลัง ใช้ได้จากทุกหน้า */
export const useInfoJob = () => useSyncExternalStore(subscribeInfo, getInfoState)

/**
 * ปุ่มเริ่มหาข้อมูลจากอินเทอร์เน็ตให้หลายเล่ม
 * งานทำเบื้องหลัง (ดู lib/infoJob) ความคืบหน้าอยู่ที่แถบด้านบนของแอป ผู้ใช้ทำอย่างอื่นต่อได้
 */
export function BulkInfo({ books, onStarted }: { books: Book[]; onStarted?: () => void }) {
  const job = useInfoJob()
  const checked = loadChecked()
  const lacking = books.filter(needsInfo)
  const todo = lacking.filter((b) => !recentlyChecked(b, checked))
  const recent = lacking.length - todo.length

  function start() {
    if (!todo.length || !confirm(t.info.confirm(todo.length, books.length - todo.length))) return
    if (startInfo(todo.map((b) => b.id))) onStarted?.()
  }

  return (
    <div className="bulk-info">
      <span className="muted bulk-info-text">
        {job.running ? t.info.busy : todo.length ? t.info.hint(books.length - lacking.length, recent) : recent ? t.info.allRecent : t.info.allDone}
      </span>
      <button className="btn primary ai-btn" disabled={!todo.length || job.running} onClick={start}>
        {t.info.start(todo.length)}
      </button>
    </div>
  )
}

/** แถบด้านบนของแอป: ความคืบหน้าของงานหาข้อมูล และผลสรุปเมื่อเสร็จ (อยู่จนกว่าจะกดปิด) */
export function InfoBanner() {
  const job = useInfoJob()
  if (job.running)
    return (
      <div className="update-banner info-banner" role="status">
        <Ring value={job.total ? job.done / job.total : undefined} />
        <span>
          {t.info.progress(Math.min(job.done + 1, job.total), job.total)}
          <span className="muted info-banner-sub">{job.stopping ? t.info.stopping : job.wait ? t.info.waiting(job.wait) : job.current}</span>
        </span>
        <button className="btn small" disabled={job.stopping} onClick={stopInfo}>
          {t.info.stop}
        </button>
      </div>
    )
  if (!job.result) return null
  return (
    <div className="update-banner info-banner" role="status">
      <span className="info-banner-result">{job.result}</span>
      <button className="btn small" onClick={clearInfoResult}>
        {t.book.zoomClose}
      </button>
    </div>
  )
}
