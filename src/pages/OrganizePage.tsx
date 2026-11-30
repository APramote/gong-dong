import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useSettingsVersion } from '../components/SyncBanner'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../db/repo'
import type { Book } from '../db/types'
import { aiOn, aiReady, askJson, askJsonWeb } from '../lib/ai'
import { aiErrorText } from '../lib/aiError'
import { AiError } from '../lib/aiCommon'
import {
  arrange,
  BATCH,
  batches,
  buildCategoryPrompt,
  categoryExamples,
  WEB_BATCH,
  buildLayoutPrompt,
  buildMergePrompt,
  capCategories,
  categorySchema,
  mergeSchema,
  readMerges,
  layoutSchema,
  planMoves,
  readCategories,
  ruleAdvice,
  type OrganizeMode,
  type OrganizePlan, followSeries } from '../lib/organize'
import { placeGroups, placeLabel } from '../placeLabel'
import { useLeaveGuard } from '../components/useLeaveGuard'
import { Ring } from '../components/Ring'
import { footprint, rowsOf, shelfWidth } from '../lib/capacity'
import { loadSettings, saveSettings } from '../lib/settings'
import { t } from '../th'

/** รายการหนังสือแบบติ๊กเลือกได้ */
const PickList = memo(function PickList({
  books,
  picked,
  onToggle,
  sub,
}: {
  books: Book[]
  picked: Set<string>
  onToggle: (id: string) => void
  sub?: (b: Book) => string
}) {
  // ทั้งแถวเป็นช่องติ๊ก (แตะตรงไหนก็เลือก) ไม่พาไปหน้าหนังสือ กันแตะพลาดแล้วหลุดจากแผนที่ AI เพิ่งทำให้
  return (
    <ul className="list">
      {books.map((b) => (
        <li key={b.id}>
          <label className="row pick-row">
            <input type="checkbox" className="pick" checked={picked.has(b.id)} onChange={() => onToggle(b.id)} />
            <span className="row-main">
              <span className="row-title">{b.title}</span>
              {sub && <span className="row-sub">{sub(b)}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
})

const toggle = (set: Set<string>, id: string) => {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** กลุ่มคำแนะนำจากกฎ: ติ๊กเลือกเล่ม เลือกปลายทาง แล้วย้าย */
function RuleGroup({
  title,
  hint,
  books,
  options,
  emptyOptions,
  sub,
}: {
  title: string
  hint: string
  books: Book[]
  options: { title: string; options: { id: string; label: string }[] }[]
  emptyOptions?: React.ReactNode
  sub: (b: Book) => string
}) {
  const [picked, setPicked] = useState(() => new Set(books.map((b) => b.id)))
  const [dest, setDest] = useState('')
  const first = options[0]?.options[0]?.id ?? ''
  const target = dest || first
  const chosen = books.filter((b) => picked.has(b.id))
  if (books.length === 0) return null
  return (
    <div className="card advice">
      <h3>{title}</h3>
      <p className="muted">{hint}</p>
      <PickList books={books} picked={picked} onToggle={(id) => setPicked((s) => toggle(s, id))} sub={sub} />
      {options.length === 0 ? (
        emptyOptions
      ) : (
        <div className="actions">
          <label className="inline-label">
            {t.organize.moveTo}
            <select value={target} onChange={(e) => setDest(e.target.value)}>
              {options.map((g) => (
                <optgroup key={g.title} label={g.title}>
                  {g.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button
            className="btn primary"
            disabled={chosen.length === 0 || !target}
            onClick={async () => {
              const name = options.flatMap((g) => g.options).find((o) => o.id === target)?.label ?? ''
              if (!confirm(t.organize.confirmMove(chosen.length, name))) return
              await repo.moveBooks(
                chosen.map((b) => b.id),
                target,
              )
            }}
          >
            {t.organize.moveN(chosen.length)}
          </button>
        </div>
      )}
    </div>
  )
}

type Scope = 'all' | 'categories' | 'places'

/** กุญแจเทียบชื่อหมวด: ไม่สนตัวพิมพ์ ช่องว่าง และรูปแบบ Unicode ("อื่นๆ" กับ "อื่น ๆ" คือหมวดเดียวกัน) */
const catKey = (name: string) => name.normalize('NFC').toLowerCase().replace(/\s+/g, '')

export function OrganizePage() {
  const books = useLiveQuery(() => repo.listBooks(), [])
  const places = useLiveQuery(() => repo.listPlaces(), []) ?? []
  const bookcases = useLiveQuery(() => repo.listBookcases(), []) ?? []
  const sessions = useLiveQuery(() => repo.listSessions(), []) ?? []
  const categories = useLiveQuery(() => repo.listCategories(), []) ?? []
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [plan, setPlan] = useState<OrganizePlan | null>(null)
  /** ความคืบหน้าระหว่าง AI ทำงาน และหมายเหตุเมื่อทำได้ไม่ครบ */
  const [progress, setProgress] = useState('')
  /** สัดส่วนงานของ AI ที่เสร็จแล้ว 0–1 (นับตามจำนวนครั้งที่ต้องเรียก AI) */
  const [ratio, setRatio] = useState(0)
  const [mode, setModeState] = useState<OrganizeMode>(() => loadSettings().organizeMode)
  // จัดเฉพาะเล่มที่ยังไม่มีที่เก็บ: หาที่ให้เล่มเหล่านั้นอย่างเดียว เล่มที่อยู่บนชั้นแล้วไม่ถูกย้ายหรือเรียงใหม่
  const [unplacedOnly, setUnplacedOnly] = useState(false)
  // ซิงก์แล้วได้วิธีจัดระเบียบที่เลือกจากเครื่องอื่น: แสดงค่าใหม่ทันที
  const pulledSettings = useSettingsVersion()
  useEffect(() => setModeState(loadSettings().organizeMode), [pulledSettings])
  const setMode = (m: OrganizeMode) => {
    setModeState(m)
    saveSettings({ ...loadSettings(), organizeMode: m })
  }
  /** หมวดของแต่ละเล่มตามแผนล่าสุด ใช้เรียงหนังสือบนชั้นตอนกดใช้แผน */
  const [plannedCats, setPlannedCats] = useState<Map<string, string>>(new Map())
  const series = useLiveQuery(() => repo.listSeries(), []) ?? []
  const seriesName = useMemo(() => new Map(series.map((x) => [x.id, x.name])), [series])
  const [partial, setPartial] = useState('')
  const [applying, setApplying] = useState(false)
  // แผนจาก AI ยังไม่ได้ใช้ ออกจากหน้าแล้วต้องเรียก AI (และเสียค่าใช้จ่าย) ใหม่
  useLeaveGuard(Boolean(plan), t.organize.unsavedLeave)
  const [pickedCats, setPickedCats] = useState<Set<string>>(new Set())
  // ขอบเขตงานของ AI: ทั้งหมวดและที่เก็บ เฉพาะหมวด หรือเฉพาะที่เก็บ (เลือกจากลิงก์ที่เปิดมา เปลี่ยนในหน้าได้)
  const [params, setParams] = useSearchParams()
  // จัดหมวด: ให้ AI ค้นเว็บสอบทวนก่อน และตรวจทวนเล่มที่มีหมวดอยู่แล้วด้วยหรือไม่
  const [web, setWeb] = useState(true)
  const [recheck, setRecheck] = useState(false)
  // จัดที่เก็บ: ที่เก็บที่ผู้ใช้ "ไม่" ให้จัด (ว่าง = จัดทุกที่ ที่เก็บที่สร้างใหม่จึงถูกรวมเอง)
  const [off, setOff] = useState<Set<string>>(new Set())
  const scope: Scope = params.get('do') === 'categories' ? 'categories' : params.get('do') === 'places' ? 'places' : 'all'
  const [pickedMoves, setPickedMoves] = useState<Set<string>>(new Set())
  // ปลายทางที่ผู้ใช้เปลี่ยนเอง: ปลายทางตามแผน → ที่เก็บที่เลือกแทน (แผนใหม่เริ่มจากว่าง)
  const [destTo, setDestTo] = useState<Map<string, string>>(new Map())
  useEffect(() => setDestTo(new Map()), [plan])

  const byId = useMemo(() => new Map((books ?? []).map((b) => [b.id, b])), [books])
  const catName = (b?: Book) => (b?.categoryId && categories.find((c) => c.id === b.categoryId)?.name) || ''
  const label = (placeId: string | null) => {
    const p = placeId ? places.find((x) => x.id === placeId) : undefined
    return p ? placeLabel(p, bookcases) : '—'
  }
  // ตารางค้นของแผน คิดครั้งเดียวต่อแผน (แผนใหญ่หลายร้อยเล่ม ติ๊กหนึ่งครั้งต้องไม่ไล่หาทั้งรายการ)
  const suggested = useMemo(() => new Map((plan?.categories ?? []).map((c) => [c.bookId, c.category])), [plan])
  const moveOf = useMemo(() => new Map((plan?.moves ?? []).map((m) => [m.bookId, m])), [plan])
  const movesByDest = useMemo(() => {
    const out = new Map<string, OrganizePlan['moves']>()
    for (const m of plan?.moves ?? []) {
      const list = out.get(m.toPlaceId)
      if (list) list.push(m)
      else out.set(m.toPlaceId, [m])
    }
    return out
  }, [plan])
  // รายการหนังสือของแผน และข้อความใต้ชื่อ เตรียมไว้ให้คงที่ รายการที่ไม่เปลี่ยนจะไม่วาดใหม่
  const catBooks = useMemo(() => (plan?.categories ?? []).map((c) => byId.get(c.bookId)).filter((b): b is Book => Boolean(b)), [plan, byId])
  const destBooks = useMemo(
    () => new Map([...movesByDest].map(([dest, moves]) => [dest, moves.map((m) => byId.get(m.bookId)).filter((b): b is Book => Boolean(b))])),
    [movesByDest, byId],
  )
  // ใต้ชื่อหนังสือในกลุ่มหมวด: หมวดเดิม (ถ้ามี) ชื่อหมวดใหม่อยู่ที่หัวกลุ่มแล้ว
  const catSub = useCallback(
    (b: Book) => {
      const now = (b.categoryId && categories.find((c) => c.id === b.categoryId)?.name) || ''
      return [b.authors, now ? t.organize.catWas(now) : ''].filter(Boolean).join(' · ')
    },
    [categories],
  )
  // ข้อเสนอจัดหมวด จัดกลุ่มตามหมวด: หมวดที่มีหนังสือมากอยู่บน
  const catGroups = useMemo(() => {
    const out = new Map<string, Book[]>()
    for (const b of catBooks) {
      const name = suggested.get(b.id) ?? ''
      const list = out.get(name)
      if (list) list.push(b)
      else out.set(name, [b])
    }
    return [...out].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'th'))
  }, [catBooks, suggested])
  const placeNames = useMemo(() => new Map(places.map((p) => [p.id, placeLabel(p, bookcases)])), [places, bookcases])
  const moveSub = useCallback(
    (b: Book) => `${b.takenAt ? t.organize.inHand : ((b.placeId && placeNames.get(b.placeId)) || t.library.noPlace)} · ${moveOf.get(b.id)?.reason ?? ''}`,
    [placeNames, moveOf],
  )
  const toggleCat = useCallback((id: string) => setPickedCats((cur) => toggle(cur, id)), [])
  const toggleMove = useCallback((id: string) => setPickedMoves((cur) => toggle(cur, id)), [])
  const advice = useMemo(() => ruleAdvice(books ?? [], places, sessions), [books, places, sessions])
  if (!books) return <p className="empty">{t.common.loading}</p>

  const groups = placeGroups(places, bookcases)
  const boxes = groups.filter((g) => g.title === t.places.boxes)
  // ปลายทางของเล่มที่ออกจากกล่อง: ชั้นและลิ้นชัก (กองไม่อยู่ในการจัดระเบียบ)
  // ปลายทางที่เลือกในแผนย้าย: ไม่รวมกอง (กองไม่อยู่ในการจัดระเบียบ ลำดับในกองต้องไม่ถูกเรียงใหม่)
  const destGroups = groups.filter((g) => g.title !== t.places.piles)
  // ที่เก็บที่เลือกจัดได้ (ชั้น ลิ้นชัก กล่อง) และจำนวนเล่มในแต่ละที่
  const pickable = destGroups.flatMap((g) => g.options)
  const offCount = pickable.filter((o) => off.has(o.id)).length
  // จัดกลุ่มสำหรับแสดงเป็นการ์ด: แยกตามตู้ (ชั้นบนลงล่าง แล้วลิ้นชัก) แล้วตามด้วยกล่อง
  const pickIds = new Set(pickable.map((o) => o.id))
  const pickGroups = [
    ...bookcases.map((bc) => {
      const inCase = places.filter((p) => p.bookcaseId === bc.id && pickIds.has(p.id))
      return { title: bc.name, items: [...inCase.filter((p) => p.kind === 'shelf').reverse(), ...inCase.filter((p) => p.kind !== 'shelf')] }
    }),
    { title: t.places.boxes, items: places.filter((p) => p.kind === 'box' && pickIds.has(p.id)) },
  ].filter((g) => g.items.length > 0)
  const countIn = new Map<string, number>()
  for (const b of books) if (b.placeId) countIn.set(b.placeId, (countIn.get(b.placeId) ?? 0) + 1)
  /** ปลายทางที่ใช้จริงของกลุ่ม: ที่ผู้ใช้เลือกแทน ถ้าที่นั้นยังอยู่ ไม่อย่างนั้นใช้ตามแผน */
  const targetOf = (dest: string) => {
    const to = destTo.get(dest)
    return to && places.some((p) => p.id === to) ? to : dest
  }
  /** เล่มที่ติ๊กไว้และต้องย้ายจริง (ไม่นับเล่มในมือ และเล่มที่อยู่ปลายทางอยู่แล้ว) */
  const realMoves = (plan?.moves ?? [])
    .filter((m) => pickedMoves.has(m.bookId) && byId.has(m.bookId) && !byId.get(m.bookId)!.takenAt)
    .map((m) => ({ ...m, toPlaceId: targetOf(m.toPlaceId) }))
    .filter((m) => byId.get(m.bookId)!.placeId !== m.toPlaceId)
  const reachable = groups.filter((g) => g.title !== t.places.boxes && g.title !== t.places.piles)
  const quiet = !advice.toBox.length && !advice.outOfBox.length && !advice.unplaced.length

  /** ข้อผิดพลาดที่ลองชุดถัดไปก็ไม่ช่วย (ปิด AI ไม่มี key โควตาหมด) หยุดเลย */
  const fatal = (e: unknown) => e instanceof AiError && ['off', 'no-key', 'bad-key', 'quota', 'credit'].includes(e.kind)

  async function analyse() {
    setBusy(true)
    setError('')
    setDone('')
    setPartial('')
    const all = books!
    let firstError: unknown = null
    try {
      // ขั้นที่ 1: จัดหมวดเล่มที่ยังไม่มีหมวด ทีละชุด (หมวดจากชุดก่อนส่งต่อให้ชุดถัดไปใช้ชื่อเดียวกัน)
      const todo = scope === 'places' ? [] : all.filter((b) => recheck || !b.categoryId)
      const unplacedCount = all.filter((b) => !b.placeId && !b.takenAt).length
      const withLayout = scope !== 'categories' && places.length > 0 && (!unplacedOnly || unplacedCount > 0)
      // จัดเฉพาะเล่มที่ยังไม่มีที่เก็บ ใช้วิธีย้ายน้อยที่สุดเสมอ (ไม่วางผังใหม่ทั้งตู้)
      const planMode: OrganizeMode = unplacedOnly ? 'minimal' : mode
      const known = categories.map((c) => c.name)
      let suggestions: OrganizePlan['categories'] = []
      const existing = categories.map((c) => c.name)
      const limit = Math.max(existing.length, loadSettings().maxCategories)
      let attempted = 0
      const groups = batches(todo, web ? WEB_BATCH : BATCH)
      // ตัวอย่างการจัดหมวดของผู้ใช้เอง (ไม่รวมเล่มที่กำลังถูกตรวจทวน) ให้ AI จัดตามแนวเดียวกัน
      const examplesFor = (group: Book[]) => categoryExamples(all, catName, new Set(group.map((b) => b.id)))
      let useWeb = web
      let webFails = 0
      let webNote = ''
      const steps = groups.length + (withLayout ? 1 : 0)
      // ไม่มีอะไรให้ AI ทำ (ทุกเล่มมีหมวดแล้ว หรือยังไม่มีที่เก็บ): บอกเลย ไม่สร้างแผนเปล่าที่ทำให้ถูกถามตอนออกจากหน้า
      if (steps === 0 && unplacedOnly && scope !== 'categories' && unplacedCount === 0) return setDone(t.organize.nothingUnplaced)
      if (steps === 0) return setDone(scope === 'places' || (scope === 'all' && todo.length === 0) ? t.organize.nothingPlaces : t.organize.nothingCats)
      const titleOf = new Map(all.map((b) => [b.id, b.title]))
      let step = 0
      let failures = 0
      setRatio(0)
      for (const group of groups) {
        setProgress(t.organize.progressCats(attempted, todo.length))
        attempted += group.length
        try {
          let raw: unknown
          if (useWeb) {
            try {
              const input = buildCategoryPrompt(group, known, limit, { web: true, seriesName, examples: examplesFor(group) })
              let data: unknown
              try {
                data = await askJsonWeb(input.prompt, categorySchema)
              } catch (e) {
                // ส่งถี่เกินโควตารายนาที (ไม่ใช่โควตาค้นเว็บหมด): รอให้ครบเวลาแล้วลองชุดเดิมอีกครั้ง
                const q = e instanceof AiError && e.kind === 'quota' ? e.quota : undefined
                if (!q || q.search || q.period === 'day') throw e
                const wait = Math.min(75, Math.max(10, Math.ceil(q.retrySeconds ?? 30)))
                for (let sec = wait; sec > 0; sec--) {
                  setProgress(t.organize.waitQuota(sec))
                  await new Promise((z) => setTimeout(z, 1000))
                }
                setProgress(t.organize.progressCats(attempted - group.length, todo.length))
                data = await askJsonWeb(input.prompt, categorySchema)
              }
              raw = { input, data }
              webFails = 0
            } catch (e) {
              // ค้นเว็บไม่ได้: จัดชุดนี้โดยไม่ค้นเว็บ ข้อผิดพลาดร้ายแรง (key เครดิต) ไม่ลองซ้ำ
              const kind = (e as AiError)?.kind
              if (e instanceof AiError && ['off', 'no-key', 'bad-key', 'credit'].includes(kind)) throw e
              // โควตาหมด หรือค้นไม่ได้สองชุดติด: ชุดที่เหลือไม่ต้องลองค้นอีก (ขัดข้องชั่วคราวครั้งเดียว ชุดถัดไปยังลองค้น)
              if (kind === 'quota' || ++webFails >= 2) useWeb = false
              webNote = t.organize.webOff
            }
          }
          const input = (raw as { input: ReturnType<typeof buildCategoryPrompt> } | undefined)?.input ?? buildCategoryPrompt(group, known, limit, { seriesName, examples: examplesFor(group) })
          const data = raw ? (raw as { data: unknown }).data : await askJson(input.prompt, categorySchema)
          for (const c of readCategories(data, input)) {
            // ใช้ตัวสะกดเดียวกับหมวดที่รู้จักแล้ว ("Manga" กับ "manga" คือหมวดเดียวกัน)
            const same = known.find((k) => catKey(k) === catKey(c.category) || catKey(k.slice(0, 40)) === catKey(c.category))
            if (!same) known.push(c.category)
            suggestions.push({ ...c, category: same ?? c.category })
          }
          failures = 0
        } catch (e) {
          firstError ??= e
          // ล้มเหลวติดกันสองชุด (เช่น เน็ตหลุด) ไม่ต้องลองชุดที่เหลือ
          if (fatal(e) || ++failures >= 2) break
        }
        setRatio(++step / steps)
      }

      // คุมจำนวนหมวด: ถ้าหมวดใหม่ทำให้เกินที่ตั้งไว้ ให้ AI รวมหมวดใหม่เข้าหมวดที่กว้างกว่า (หมวดเดิมของผู้ใช้ไม่แตะ)
      if (known.length > limit && !(firstError && fatal(firstError))) {
        setProgress(t.organize.progressMerge)
        const stats = known.map((name) => {
          const mine = suggestions.filter((c) => c.category === name)
          const count = mine.length + all.filter((b) => b.categoryId && catName(b) === name).length
          return { name, count, samples: mine.slice(0, 3).map((c) => titleOf.get(c.bookId) ?? '') }
        })
        try {
          const map = readMerges(await askJson(buildMergePrompt(stats, limit, existing), mergeSchema), known, existing)
          suggestions = suggestions.map((c) => ({ ...c, category: map.get(c.category) ?? c.category }))
        } catch (e) {
          firstError ??= e
        }
      }
      // ด่านสุดท้ายไม่พึ่ง AI: ยังเกินอยู่ก็รวมหมวดใหม่ที่เล็กที่สุดเป็น "อื่น ๆ"
      const before = suggestions.length
      suggestions = capCategories(suggestions, existing, limit)
      const dropped = before - suggestions.length
      // ตรวจทวน: เสนอเฉพาะเล่มที่ AI เห็นว่าควรเปลี่ยนหมวด
      const sameAsNow = (c: { bookId: string; category: string }) => catKey(catName(byId.get(c.bookId))) === catKey(c.category)
      const checked = suggestions.length
      // เล่มที่มีหมวดอยู่แล้ว: เสนอย้ายได้เฉพาะไปหมวดที่มีอยู่ (ไม่ดันเล่มที่จัดไว้ดีแล้วไปหมวดใหม่หรือ "อื่น ๆ" ที่เกิดจากการคุมจำนวนหมวด)
      const existingKeys = new Set(existing.map(catKey))
      if (recheck) suggestions = suggestions.filter((c) => !sameAsNow(c) && (!catName(byId.get(c.bookId)) || existingKeys.has(catKey(c.category))))

      // ขั้นที่ 2: ให้ AI วางผังระดับหมวด แล้วแอปคิดการย้ายรายเล่มเอง
      let layout: Pick<OrganizePlan, 'summary' | 'tips' | 'moves'> = { summary: '', tips: [], moves: [] }
      if (withLayout && !(firstError && fatal(firstError))) {
        setProgress(t.organize.progressLayout)
        setRatio(Math.max(step, groups.length) / steps)
        const categoryOf = new Map<string, string>()
        for (const b of all) if (b.categoryId) categoryOf.set(b.id, catName(b))
        for (const c of suggestions) categoryOf.set(c.bookId, c.category)
        try {
          // ชั้นที่ใส่ความกว้างไว้: คิดที่ว่างจากความหนาของหนังสือจริง (และบอก AI ว่าจุได้ประมาณกี่เล่ม)
          const capacity = new Map<string, number>()
          const fits = new Map<string, number>()
          const average = all.length ? all.reduce((n, b) => n + footprint(b), 0) / all.length : 2.3
          for (const p of places) {
            const width = shelfWidth(p, bookcases.find((x) => x.id === p.bookcaseId))
            if (width === null) continue
            capacity.set(p.id, width * rowsOf(p))
            fits.set(p.id, Math.max(1, Math.floor((width * rowsOf(p)) / average)))
          }
          // จัดเฉพาะที่เก็บที่เลือก: ดูหนังสือที่ยังไม่มีที่เก็บกับหนังสือในที่เก็บที่เลือก และวางลงในที่เก็บที่เลือกเท่านั้น
          const usePlaces = places.filter((p) => !off.has(p.id))
          // ชุดที่มีเล่มอยู่ในที่เก็บที่ไม่ได้เลือก: ไม่แตะทั้งชุด (ไม่อย่างนั้นเล่มที่เห็นจะถูกย้ายแยกจากชุด)
          const seriesOutside = new Set(all.filter((b) => b.seriesId && b.placeId && off.has(b.placeId)).map((b) => b.seriesId))
          const useBooks = off.size ? all.filter((b) => (!b.placeId || !off.has(b.placeId)) && !(b.seriesId && seriesOutside.has(b.seriesId))) : all
          const input = buildLayoutPrompt(useBooks, usePlaces, bookcases, categoryOf, planMode, fits)
          layout = planMoves(await askJson(input.prompt, layoutSchema), input, useBooks, usePlaces, sessions, categoryOf, { mode: planMode, seriesName, capacity, unplacedOnly })
          // เฉพาะเล่มที่ยังไม่มีที่เก็บ: ทิ้งข้อเสนอย้ายเล่มที่อยู่บนชั้นหรือในกล่องแล้ว
          if (unplacedOnly) {
            const unplaced = new Set(useBooks.filter((b) => !b.placeId && !b.takenAt).map((b) => b.id))
            // คำสรุปและคำแนะนำของ AI พูดถึงทั้งคลัง ไม่ตรงกับแผนที่วางเฉพาะเล่มที่ยังไม่มีที่ จึงไม่แสดง
            // ชุดที่อยู่ในที่เก็บที่ไม่ได้เลือก: เล่มของชุดที่ยังไม่มีที่ ตามไปอยู่กับชุด (ไม่อย่างนั้นเล่มนั้นจะไม่ได้ข้อเสนอเลย)
            layout = { summary: '', tips: [], moves: [...layout.moves.filter((m) => unplaced.has(m.bookId)), ...followSeries(all, seriesOutside, seriesName)] }
          }
          setPlannedCats(categoryOf)
        } catch (e) {
          firstError ??= e
        }
      }

      const gotSomething = suggestions.length > 0 || layout.moves.length > 0 || Boolean(layout.summary)
      // ไม่ได้อะไรเลยและมีข้อผิดพลาด = ล้มเหลว ส่วนได้บางส่วนให้ใช้ได้ พร้อมบอกว่าไม่ครบเพราะอะไร
      if (firstError && !gotSomething) return setError(aiErrorText(firstError))
      const recheckNote =
        recheck && scope !== 'places'
          ? t.organize.rechecked(checked, suggestions.filter((c) => !catName(byId.get(c.bookId))).length, suggestions.filter((c) => catName(byId.get(c.bookId))).length)
          : ''
      const notes = [
        firstError ? (recheck ? t.organize.partialRecheck(checked, todo.length, aiErrorText(firstError)) : t.organize.partial(suggestions.length, todo.length, aiErrorText(firstError))) : recheckNote,
        // หมวดเต็มเพดานแล้ว AI ยังเสนอหมวดใหม่: เล่มเหล่านั้นยังไม่ได้หมวด บอกให้รู้และบอกทางแก้ (โหมดตรวจทวนไม่เกี่ยว เล่มยังอยู่หมวดเดิม)
        !recheck && dropped > 0 ? t.organize.capDropped(dropped, limit) : '',
        webNote,
      ].filter(Boolean)
      // ไม่มีอะไรให้รับเลย (เช่น ตรวจทวนแล้วหมวดเดิมเหมาะทุกเล่ม): บอกผล ไม่สร้างแผนเปล่าที่ทำให้ถูกถามตอนออกจากหน้า
      if (!suggestions.length && !layout.moves.length && !layout.summary && !layout.tips.length) return setDone(notes.join(' ') || t.organize.nothing)
      setPartial(notes.join(' '))
      setPlan({ ...layout, categories: suggestions })
      setPickedCats(new Set(suggestions.map((c) => c.bookId)))
      setPickedMoves(new Set(layout.moves.map((m) => m.bookId)))
    } catch (e) {
      setError(aiErrorText(e))
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  async function apply() {
    if (!plan || applying) return
    setApplying(true)
    setError('')
    try {
      // เล่มที่ถูกลบหรือถูกหยิบไปหลังวิเคราะห์ ไม่ทำอะไรกับเล่มนั้น
      const cats = plan.categories.filter((c) => pickedCats.has(c.bookId) && byId.has(c.bookId))
      // ปลายทางใช้ตามที่ผู้ใช้ปรับ เล่มที่อยู่ที่นั่นอยู่แล้วไม่ต้องย้าย
      const moves = realMoves
      // ตั้งหมวดทีละหมวด และย้ายทีละปลายทาง ในธุรกรรมเดียวต่อกลุ่ม (เร็วกว่าเขียนทีละเล่มมาก)
      const byCategory = new Map<string, string[]>()
      for (const c of cats) byCategory.set(c.category, [...(byCategory.get(c.category) ?? []), c.bookId])
      let catSet = 0
      for (const [name, ids] of byCategory) catSet += await repo.setCategoryMany(ids, await repo.ensureCategory(name))
      const byDest = new Map<string, string[]>()
      for (const m of moves) byDest.set(m.toPlaceId, [...(byDest.get(m.toPlaceId) ?? []), m.bookId])
      let moved = 0
      for (const [placeId, ids] of byDest) moved += await repo.moveBooks(ids, placeId)
      // เรียงหนังสือในที่เก็บที่มีการย้ายเข้า ใช้หมวดตามที่ผู้ใช้ติ๊กรับจริง (ข้อเสนอที่ไม่ได้ติ๊กไม่นับ)
      const cat = new Map(plannedCats)
      for (const c of plan.categories) if (!pickedCats.has(c.bookId)) cat.delete(c.bookId)
      let sorted = 0
      // เฉพาะเล่มที่ยังไม่มีที่เก็บ: วางต่อท้ายในที่เก็บ ไม่เรียงเล่มที่อยู่เดิมใหม่
      for (const placeId of unplacedOnly ? [] : byDest.keys()) {
        const inPlace = await repo.booksIn(placeId)
        sorted += await repo.setOrder(placeId, arrange(inPlace, mode, cat, seriesName))
      }
      setDone(t.organize.applied(catSet, moved) + (sorted ? ` ${t.organize.sorted}` : ''))
      setPlan(null)
    } catch {
      setError(t.organize.applyFailed)
    } finally {
      setApplying(false)
    }
  }


  return (
    <>
      <div className="page-head">
        <h1>{aiOn() ? t.organize.scopeTitle[scope] : t.organize.title}</h1>
      </div>
      {!plan && aiOn() && (
        <div className="chips" role="group" aria-label={t.organize.scopeLabel}>
          {(['all', 'categories', 'places'] as const).map((k) => (
            <button
              key={k}
              className={scope === k ? 'on' : ''}
              aria-pressed={scope === k}
              disabled={busy}
              onClick={() => setParams({ ...(k === 'all' ? {} : { do: k }), ...(params.get('from') ? { from: params.get('from')! } : {}) }, { replace: true })}
            >
              {t.organize.scope[k]}
            </button>
          ))}
        </div>
      )}

      {/* แผนของ AI ครอบคลุมคำแนะนำเบื้องต้นแล้ว ระหว่างดูแผนซ่อนส่วนนี้ไว้ ไม่ให้เล่มเดียวกันถูกเสนอสองที่ */}
      {!plan && (scope === 'all' || !aiOn()) && (
      <section>
        <h2>{t.organize.rules}</h2>
        <p className="muted">{t.organize.rulesHint}</p>
        {quiet && <p className="empty">{t.organize.allGood}</p>}
        <RuleGroup
          key={`box-${advice.toBox.length}`}
          title={t.organize.toBox(advice.toBox.length)}
          hint={t.organize.toBoxHint}
          books={advice.toBox}
          options={boxes}
          emptyOptions={
            <p className="muted">
              {t.organize.noBox}{' '}
              <Link className="link" to="/scan">
                {t.organize.createBox}
              </Link>
            </p>
          }
          sub={(b) => label(b.placeId)}
        />
        <RuleGroup
          key={`out-${advice.outOfBox.length}`}
          title={t.organize.outOfBox(advice.outOfBox.length)}
          hint={t.organize.outOfBoxHint}
          books={advice.outOfBox}
          options={reachable}
          sub={(b) => label(b.placeId)}
        />
        {advice.unplaced.length > 0 && (
          <p>
            <Link className="link" to="/place/none">
              {t.organize.unplaced(advice.unplaced.length)}
            </Link>
          </p>
        )}
        {advice.noCategory.length > 0 && <p className="muted">{t.organize.noCategory(advice.noCategory.length)}</p>}
      </section>
      )}

      {!aiOn() && <p className="muted">{t.ai.off}</p>}
      {aiOn() && (
      <section>
        <h2>{t.organize.scopeAi[scope]}</h2>
        <p className="muted">{scope === 'all' ? t.organize.aiHint(BATCH) : scope === 'categories' && recheck ? t.organize.recheckLead : t.organize.scopeHint[scope]}</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {busy && progress && (
          <p className="muted working" role="status">
            <Ring value={ratio} />
            {progress}
          </p>
        )}
        {done && (
          <p className="ok" role="status">
            {done}
          </p>
        )}
        {!plan && scope !== 'categories' && (
          <div className="mode-pick">
            <div className="chips" role="group" aria-label={t.organize.modeLabel}>
              {(['minimal', 'full'] as const).map((m) => (
                <button
                  key={m}
                  className={!unplacedOnly && mode === m ? 'on' : ''}
                  aria-pressed={!unplacedOnly && mode === m}
                  disabled={busy}
                  onClick={() => {
                    setUnplacedOnly(false)
                    setMode(m)
                  }}
                >
                  {t.organize.mode[m]}
                </button>
              ))}
              <button className={unplacedOnly ? 'on' : ''} aria-pressed={unplacedOnly} disabled={busy} onClick={() => setUnplacedOnly(true)}>
                {t.organize.unplacedMode(advice.unplaced.length)}
              </button>
            </div>
            <p className="muted">{unplacedOnly ? t.organize.unplacedHint : t.organize.modeHint[mode]}</p>
          </div>
        )}
        {!plan && scope !== 'categories' && (pickable.length > 1 || offCount > 0) && (
          <details className="place-pick" open={pickable.length <= 8 || undefined}>
            <summary>{t.organize.placePick(pickable.length - offCount, pickable.length)}</summary>
            <p className="muted">{t.organize.placePickHint}</p>
            <p className="actions">
              <button type="button" className="link-btn" disabled={busy} onClick={() => setOff(new Set())}>
                {t.organize.selectAll}
              </button>
              <button type="button" className="link-btn" disabled={busy} onClick={() => setOff(new Set(pickable.map((o) => o.id)))}>
                {t.organize.selectNone}
              </button>
            </p>
            {pickGroups.map((g, gi) => (
              <fieldset key={`${gi}-${g.title}`} className="place-pick-group">
                <legend>{g.title}</legend>
                <div className="place-tiles">
                  {g.items.map((o) => (
                    <label key={o.id} className={`place-tile${off.has(o.id) ? '' : ' on'}`}>
                      <input
                        type="checkbox"
                        checked={!off.has(o.id)}
                        disabled={busy}
                        onChange={() =>
                          setOff((cur) => {
                            const next = new Set(cur)
                            if (!next.delete(o.id)) next.add(o.id)
                            return next
                          })
                        }
                      />
                      <span className="place-tile-text">
                        <strong>{o.name}</strong>
                        <span className="muted">{t.dash.books(countIn.get(o.id) ?? 0)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </details>
        )}
        {!plan && scope !== 'categories' && pickable.length > 0 && offCount === pickable.length && <p className="error">{t.organize.placePickNone}</p>}
        {!plan && scope !== 'places' && (
          <div className="organize-opts">
            <label className="check">
              <input type="checkbox" checked={web} disabled={busy} onChange={(e) => setWeb(e.target.checked)} />
              <span>
                {t.organize.web}
                <span className="muted"> {t.organize.webHint}</span>
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={recheck} disabled={busy} onChange={(e) => setRecheck(e.target.checked)} />
              <span>
                {t.organize.recheck}
                <span className="muted"> {t.organize.recheckHint}</span>
              </span>
            </label>
          </div>
        )}
        {!plan && (
          <button
            className="btn primary ai-btn"
            disabled={busy || !aiReady() || books.length === 0 || (scope !== 'categories' && pickable.length > 0 && offCount === pickable.length)}
            onClick={analyse}
          >
            {busy ? t.organize.aiBusy : t.organize.aiRun}
          </button>
        )}
        {!aiReady() && (
          <p className="muted">
            {t.add.needKey}{' '}
            <Link to="/settings" className="link">
              {t.add.goSettings}
            </Link>
          </p>
        )}

        {plan && (
          <div className="plan">
            {partial && (
              <p className="muted" role="status">
                {partial}
              </p>
            )}
            {places.length === 0 && scope !== 'categories' && (
              <p className="muted">
                {t.organize.noPlaces}{' '}
                <Link className="link" to="/scan">
                  {t.scan.open}
                </Link>
              </p>
            )}
            {plan.summary && (
              <div className="card">
                <h3>{t.organize.summary}</h3>
                <p>{plan.summary}</p>
              </div>
            )}
            {plan.tips.length > 0 && (
              <div className="card">
                <h3>{t.organize.tips}</h3>
                <ul className="tips">
                  {plan.tips.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              </div>
            )}
            {!plan.categories.length && !plan.moves.length && (places.length > 0 || scope === 'categories') && <p className="empty">{t.organize.nothing}</p>}

            {plan.categories.length > 0 && (
              <div className="card">
                <div className="section-head">
                  <h3>{t.organize.categoriesIn(plan.categories.length, catGroups.length)}</h3>
                  <span className="actions">
                    <button className="link-btn" onClick={() => setPickedCats(new Set(plan.categories.map((c) => c.bookId)))}>
                      {t.organize.selectAll}
                    </button>
                    <button className="link-btn" onClick={() => setPickedCats(new Set())}>
                      {t.organize.selectNone}
                    </button>
                  </span>
                </div>
                <p className="muted">{t.organize.catPickHint}</p>
                {/* แสดงเป็นหมวด แล้วหนังสือในหมวดอยู่ข้างใต้ (หมวดเล็กเปิดไว้ให้) ติ๊กที่ชื่อหมวด = เลือกทั้งหมวด */}
                {catGroups.map(([name, list]) => {
                  const ids = list.map((b) => b.id)
                  const chosen = ids.filter((id) => pickedCats.has(id)).length
                  return (
                    <div key={name} className="dest-group">
                      <label className="check dest-head">
                        <input
                          type="checkbox"
                          checked={chosen === ids.length}
                          ref={(el) => {
                            if (el) el.indeterminate = chosen > 0 && chosen < ids.length
                          }}
                          onChange={() =>
                            setPickedCats((cur) => {
                              const next = new Set(cur)
                              for (const id of ids) chosen === ids.length ? next.delete(id) : next.add(id)
                              return next
                            })
                          }
                        />
                        <span>
                          {name}
                          {!categories.some((c) => c.name.toLowerCase() === name.toLowerCase()) && <span className="muted"> {t.book.tipNew}</span>}{' '}
                          <span className="muted">{t.organize.pickedOf(chosen, ids.length)}</span>
                        </span>
                      </label>
                      <details className="dest-books" open={ids.length <= 12 || undefined}>
                        <summary>{t.organize.showBooks(ids.length)}</summary>
                        <PickList books={list} picked={pickedCats} onToggle={toggleCat} sub={catSub} />
                      </details>
                    </div>
                  )
                })}
              </div>
            )}

            {plan.moves.length > 0 && (
              <div className="card">
                <div className="section-head">
                  <h3>{t.organize.moves(plan.moves.length)}</h3>
                  <span className="actions">
                    <button className="link-btn" onClick={() => setPickedMoves(new Set(plan.moves.map((m) => m.bookId)))}>
                      {t.organize.selectAll}
                    </button>
                    <button className="link-btn" onClick={() => setPickedMoves(new Set())}>
                      {t.organize.selectNone}
                    </button>
                  </span>
                </div>
                <p className="muted">{t.organize.pickHint}</p>
                {[...movesByDest].map(([dest, moves]) => {
                  const ids = moves.map((m) => m.bookId)
                  const chosen = ids.filter((id) => pickedMoves.has(id)).length
                  const target = targetOf(dest)
                  const stay = (destBooks.get(dest) ?? []).filter((b) => b.placeId === target).length
                  return (
                  <div key={dest} className="dest-group">
                    {/* ติ๊กที่หัวข้อ = เลือกหรือไม่เลือกทั้งที่เก็บนี้ รายเล่มอยู่ในส่วนพับด้านล่าง (กลุ่มเล็กเปิดไว้ให้) */}
                    <label className="check dest-head">
                      <input
                        type="checkbox"
                        checked={chosen === ids.length}
                        ref={(el) => {
                          if (el) el.indeterminate = chosen > 0 && chosen < ids.length
                        }}
                        onChange={() =>
                          setPickedMoves((cur) => {
                            const next = new Set(cur)
                            for (const id of ids) chosen === ids.length ? next.delete(id) : next.add(id)
                            return next
                          })
                        }
                      />
                      <span>
                        → {label(target)} <span className="muted">{t.organize.pickedOf(chosen, ids.length)}</span>
                      </span>
                    </label>
                    <label className="dest-change">
                      <span>{t.organize.destChange}</span>
                      <select
                        value={target}
                        onChange={(e) =>
                          setDestTo((cur) => {
                            const next = new Map(cur)
                            if (e.target.value === dest) next.delete(dest)
                            else next.set(dest, e.target.value)
                            return next
                          })
                        }
                      >
                        {destGroups.map((g) => (
                          <optgroup key={g.title} label={g.title}>
                            {g.options.filter((o) => !off.has(o.id) || o.id === target || o.id === dest).map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    {target !== dest && (
                      <p className="muted dest-note">
                        {t.organize.destWas(label(dest))}
                        {stay > 0 && ` ${t.organize.destStay(stay)}`}
                      </p>
                    )}
                    <details className="dest-books" open={ids.length <= 12 || undefined}>
                      <summary>{t.organize.showBooks(ids.length)}</summary>
                      <PickList books={destBooks.get(dest) ?? []} picked={pickedMoves} onToggle={toggleMove} sub={moveSub} />
                    </details>
                  </div>
                  )
                })}
              </div>
            )}

            <div className="actions">
              <button
                className="btn primary"
                disabled={applying || (!pickedCats.size && !realMoves.length)}
                onClick={apply}
              >
                {applying && <Ring size={18} />}
                {t.organize.apply(pickedCats.size, realMoves.length)}
              </button>
              <button className="btn" onClick={() => setPlan(null)}>
                {t.common.cancel}
              </button>
            </div>
          </div>
        )}
      </section>
      )}
    </>
  )
}
