import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { t } from '../th'

/**
 * ช่องเลือกแท็ก: พิมพ์เพื่อค้นหาแท็ก แล้วแตะหรือกด Enter เพื่อเพิ่มเป็นตัวกรอง
 * ไม่พิมพ์อะไร: แสดงแท็กที่ใช้มากที่สุดก่อน ลูกศรขึ้นลงเลื่อนตัวเลือก Esc ปิด
 */
export function TagPicker({
  tags,
  all,
  chosen,
  onPick,
}: {
  /** แท็กที่เลือกได้ตอนนี้ (ผ่านตัวกรองอื่นแล้ว) */
  tags: { name: string; n: number }[]
  /** แท็กทั้งหมดในคลัง: ใช้บอกว่าแท็กที่พิมพ์มีอยู่จริงแต่ถูกตัวกรองอื่นตัดออก */
  all?: string[]
  chosen: string[]
  onPick: (tag: string) => void
}) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  // -1 = ยังไม่ได้เลื่อนเลือก (Enter ตอนช่องว่างจะไม่เพิ่มแท็กที่ไม่ได้ตั้งใจ)
  const [active, setActive] = useState(-1)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const matches = useMemo(() => {
    const q = text.trim().replace(/^#/, '').toLowerCase()
    const taken = new Set(chosen.map((x) => x.toLowerCase()))
    const pool = tags.filter((x) => !taken.has(x.name.toLowerCase()))
    if (!q) return pool.slice(0, 30)
    // ขึ้นต้นด้วยคำที่พิมพ์มาก่อน แล้วตามด้วยแท็กที่มีคำนั้นอยู่ตรงไหนก็ได้
    const starts = pool.filter((x) => x.name.toLowerCase().startsWith(q))
    const inside = pool.filter((x) => !x.name.toLowerCase().startsWith(q) && x.name.toLowerCase().includes(q))
    return [...starts, ...inside].slice(0, 30)
  }, [tags, chosen, text])
  const pick = (name: string) => {
    onPick(name)
    setText('')
    setActive(-1)
    input.current?.focus()
  }
  const show = open && matches.length > 0
  // เลื่อนด้วยลูกศร: ตัวเลือกที่เน้นอยู่ต้องมองเห็นเสมอ
  useEffect(() => {
    if (show && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, show, listId])
  return (
    <div className="tag-picker">
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label={t.library.tagFilter}
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 && active < matches.length ? `${listId}-${active}` : undefined}
        placeholder={chosen.length ? t.library.tagAddMore : t.library.tagAdd}
        value={text}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        // ปิดหลังแตะตัวเลือกเสร็จ (ตัวเลือกใช้ onMouseDown จึงทำงานก่อน blur)
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setText(e.target.value)
          // พิมพ์แล้ว: ตัวแรกที่ตรงพร้อมให้กด Enter
          setActive(e.target.value.trim() ? 0 : -1)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          // กำลังประกอบตัวอักษร (ญี่ปุ่น จีน เกาหลี): Enter คือยืนยันคำ ไม่ใช่เลือกแท็ก
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            setActive((i) => Math.max(0, Math.min(i + 1, matches.length - 1)))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => Math.max(i - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (show && matches[active]) pick(matches[active].name)
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      {show && (
        <ul className="tag-options" id={listId} role="listbox" aria-label={t.library.tagFilter} onMouseDown={(e) => e.preventDefault()}>
          {matches.map((x, i) => (
            <li
              key={x.name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(x.name)
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span>#{x.name}</span>
              <span className="muted">{x.n}</span>
            </li>
          ))}
        </ul>
      )}
      {open && matches.length === 0 && (text.trim() || open) && (
        <p className="tag-options-empty muted" role="status">
          {!text.trim() ? t.library.tagsNoneLeft : all?.some((x) => x.toLowerCase().includes(text.trim().replace(/^#/, '').toLowerCase())) ? t.library.tagNoneHere : t.library.tagNone}
        </p>
      )}
    </div>
  )
}
