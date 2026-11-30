import { lazy, StrictMode, Suspense, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { createHashRouter, Link, NavLink, Outlet, RouterProvider, useLocation, useNavigate, useRouteError, useParams } from 'react-router-dom'
import '@fontsource-variable/noto-serif-thai/wght.css'
import './styles.css'
import { t } from './th'
import { UpdateBanner } from './components/UpdateBanner'
import { SyncBanner, SyncChip, useAutoSync } from './components/SyncBanner'
import { InfoBanner } from './components/BulkInfo'
import { Toast } from './components/Toast'
import { start as startAutoSync } from './lib/autosync'
import { repo } from './db/repo'
import { loadChecked } from './lib/infoJob'
import { LibraryPage } from './pages/LibraryPage'
import { BookFormPage } from './pages/BookFormPage'
import { PlacesPage } from './pages/PlacesPage'
import { PlacePage } from './pages/PlacePage'
import { AddPage } from './pages/AddPage'
import { ReadingPage } from './pages/ReadingPage'

/** หน้าที่ใช้ไม่บ่อยโหลดเมื่อเปิดครั้งแรก ทำให้แอปเปิดเร็วขึ้น */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })))
const SettingsPage = page(() => import('./pages/SettingsPage'), 'SettingsPage')
const ScanStoragePage = page(() => import('./pages/ScanStoragePage'), 'ScanStoragePage')
const BookcaseViewPage = page(() => import('./pages/BookcaseViewPage'), 'BookcaseViewPage')
const OrganizePage = page(() => import('./pages/OrganizePage'), 'OrganizePage')
const DashboardPage = page(() => import('./pages/DashboardPage'), 'DashboardPage')
const CategoriesPage = page(() => import('./pages/CategoriesPage'), 'CategoriesPage')
const RandomPage = page(() => import('./pages/RandomPage'), 'RandomPage')
const CheckPage = page(() => import('./pages/CheckPage'), 'CheckPage')
const DuplicatesPage = page(() => import('./pages/DuplicatesPage'), 'DuplicatesPage')
const MisplacedPage = page(() => import('./pages/MisplacedPage'), 'MisplacedPage')
const TidyPage = page(() => import('./pages/TidyPage'), 'TidyPage')
const BoxingPage = page(() => import('./pages/BoxingPage'), 'BoxingPage')
const WishlistPage = page(() => import('./pages/WishlistPage'), 'WishlistPage')
const SeriesListPage = page(() => import('./pages/SeriesPage'), 'SeriesListPage')
const SeriesPage = page(() => import('./pages/SeriesPage'), 'SeriesPage')
const QuotesPage = page(() => import('./pages/QuotesPage'), 'QuotesPage')
const LabelsPage = page(() => import('./pages/LabelsPage'), 'LabelsPage')
const YearPage = page(() => import('./pages/YearPage'), 'YearPage')

/** ไฟล์ของเวอร์ชันเก่าถูกลบไปแล้ว (แอปอัปเดตระหว่างเปิดอยู่) — โหลดหน้าใหม่ครั้งเดียว */
const RELOADED = 'gong-dong.reloaded-for-update'
function reloadOnce(): boolean {
  try {
    if (sessionStorage.getItem(RELOADED)) return false
    sessionStorage.setItem(RELOADED, '1')
  } catch {
    // เก็บค่าไม่ได้ ก็ยังลองโหลดใหม่ได้
  }
  location.reload()
  return true
}
window.addEventListener('vite:preloadError', (e) => {
  if (reloadOnce()) e.preventDefault()
})
window.addEventListener('load', () => {
  // โหลดสำเร็จแล้ว ล้างเครื่องหมาย ให้ครั้งหน้าโหลดใหม่ได้อีก
  setTimeout(() => {
    try {
      sessionStorage.removeItem(RELOADED)
    } catch {
      // ไม่เป็นไร
    }
  }, 5000)
})

// เฝ้าการเปลี่ยนแปลงของข้อมูล เพื่อซิงก์อัตโนมัติหลังแก้ไข 1 นาที
startAutoSync()
// ครั้งเดียวต่อเครื่อง: ติดเครื่องหมายให้เล่มที่ AI เติมข้อมูลไว้ก่อนมีเครื่องหมายนี้
try {
  if (!localStorage.getItem('gong-dong.aiFilledBackfill')) {
    void repo.backfillAiFilled(loadChecked()).then(() => localStorage.setItem('gong-dong.aiFilledBackfill', '1'))
  }
} catch {
  // จำไม่ได้ก็ไม่เป็นไร เล่มที่ AI เติมหลังจากนี้ยังได้เครื่องหมาย
}

// ขอให้เบราว์เซอร์เก็บข้อมูลแบบถาวร ไม่ลบทิ้งเองเมื่อพื้นที่เหลือน้อย (สำคัญบน iOS)
navigator.storage?.persist?.().catch(() => {
  // ไม่อนุญาตก็ใช้งานได้ตามปกติ
})

/** ไอคอนเส้นบางของแถบเมนูล่าง */
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const ICONS = {
  library: 'M5 4v16M9 4v16M13 5l4 15M19 4v16',
  reading: 'M12 6c-2-1.5-5-2-8-1.5v13c3-.5 6 0 8 1.5m0-13c2-1.5 5-2 8-1.5v13c-3-.5-6 0-8 1.5m0-13v13',
  stats: 'M5 20V12M10 20V6M15 20v-5M20 20V9',
  places: 'M4 4h16v16H4zM4 9.5h16M4 15h16',
  settings:
    'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14.2 3h-4.4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2 1.2l.4 2.6h4.4l.4-2.6a7 7 0 0 0 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z',
}

/** หน้าย่อยแต่ละหน้าอยู่ใต้แท็บไหน ใช้ไฮไลต์แท็บและทำลิงก์ย้อนกลับ */
const GROUPS: { root: string; label: string; paths: string[] }[] = [
  { root: '/reading', label: t.nav.reading, paths: ['/reading'] },
  { root: '/places', label: t.nav.places, paths: ['/places', '/place', '/view', '/labels', '/organize', '/scan', '/misplaced', '/tidy', '/boxing'] },
  { root: '/stats', label: t.nav.stats, paths: ['/stats', '/year'] },
  { root: '/', label: t.nav.library, paths: ['/add', '/book', '/check', '/duplicates', '/wishlist', '/series', '/quotes', '/random', '/categories'] },
]
/** หน้าที่มีลิงก์ย้อนกลับของตัวเองอยู่แล้ว */
const OWN_BACK = ['/categories', '/place', '/view']
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/** หน้าหนังสือเริ่มสถานะใหม่ทุกครั้งที่เปลี่ยนเล่ม (ไม่ถือโหมดดู/แก้ไขหรือค่าในฟอร์มของเล่มก่อนหน้ามาด้วย) */
function BookRoute() {
  const { id } = useParams()
  return <BookFormPage key={id ?? 'new'} />
}

function Layout() {
  const sync = useAutoSync()
  const { pathname, search } = useLocation()
  // จัดหมวดโดย AI เปิดมาจากหน้าหมวดหมู่ ทางกลับจึงเป็นหน้าหมวดหมู่ (แท็บคลัง) ไม่ใช่ที่เก็บ
  const query = new URLSearchParams(search)
  const fromCategories = pathname === '/organize' && query.get('do') === 'categories' && query.get('from') !== 'tidy'
  const navigate = useNavigate()
  const tidyChild = !fromCategories && (pathname === '/organize' || pathname === '/misplaced' || pathname === '/boxing')
  const group = pathname === '/' || fromCategories ? GROUPS[3] : GROUPS.find((g) => g.paths.some((p) => under(pathname, p)))
  const isRoot = pathname === '/' || GROUPS.some((g) => g.root === pathname)
  const tab = (to: string, label: string, icon: string) => (
    <Link to={to} className={group?.root === to ? 'active' : undefined} aria-current={pathname === to ? 'page' : undefined}>
      <Icon d={icon} />
      <span>{label}</span>
    </Link>
  )
  return (
    <>
      <header className="topbar">
        <NavLink to="/" className="brand" end>
          <img className="brand-icon" src="./icon.svg" alt="" width="28" height="28" />
          {t.appName}
        </NavLink>
        <span className="topbar-space" />
        <SyncChip />
        <NavLink
          to="/settings"
          className="icon-link"
          aria-label={sync.pending ? t.sync.pendingDot : t.nav.settings}
          title={sync.pending ? t.sync.pending : t.nav.settings}
        >
          <Icon d={ICONS.settings} />
          {sync.pending && <span className="dot" aria-hidden />}
        </NavLink>
      </header>
      <UpdateBanner />
      <SyncBanner />
      <InfoBanner />
      <main>
        {/* หน้าย่อย: ทางกลับไปหน้าหลักของแท็บ (หน้าตั้งค่ากลับไปหน้าก่อนหน้า) */}
        {!isRoot && !OWN_BACK.some((p) => under(pathname, p)) && (
          <p className="muted back-line">
            {group ? (
              <Link to={fromCategories ? '/categories' : tidyChild ? '/tidy' : group.root}>‹ {fromCategories ? t.categories.title : tidyChild ? t.tidy.title : group.label}</Link>
            ) : (
              <button className="link-btn" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
                ‹ {t.common.back}
              </button>
            )}
          </p>
        )}
        <Suspense fallback={<p className="empty">{t.common.loading}</p>}>
          <Outlet />
        </Suspense>
      </main>
      <Toast />
      <nav className="tabbar" aria-label={t.nav.menu}>
        {tab('/', t.nav.library, ICONS.library)}
        {tab('/reading', t.nav.reading, ICONS.reading)}
        {tab('/places', t.nav.places, ICONS.places)}
        {tab('/stats', t.nav.stats, ICONS.stats)}
      </nav>
    </>
  )
}

/** เกิดข้อผิดพลาดที่ไม่คาดคิด: แสดงข้อความแทนหน้าว่าง พร้อมปุ่มโหลดใหม่ */
function ErrorPage() {
  const error = useRouteError()
  const chunk = /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(String(error))
  if (chunk && reloadOnce()) return null
  return (
    <main>
      <div className="empty">
        <h1>{t.common.errorTitle}</h1>
        <p>{chunk ? t.common.errorUpdate : t.common.errorBody}</p>
        <p>
          <button className="btn primary" onClick={() => location.reload()}>
            {t.common.reload}
          </button>
        </p>
      </div>
    </main>
  )
}

const router = createHashRouter([
  {
    path: '/',
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <LibraryPage /> },
      { path: 'add', element: <AddPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'reading', element: <ReadingPage /> },
      { path: 'scan', element: <ScanStoragePage /> },
      { path: 'organize', element: <OrganizePage /> },
      { path: 'stats', element: <DashboardPage /> },
      { path: 'categories', element: <CategoriesPage /> },
      { path: 'random', element: <RandomPage /> },
      { path: 'check', element: <CheckPage /> },
      { path: 'duplicates', element: <DuplicatesPage /> },
      { path: 'misplaced', element: <MisplacedPage /> },
      { path: 'tidy', element: <TidyPage /> },
      { path: 'boxing', element: <BoxingPage /> },
      { path: 'wishlist', element: <WishlistPage /> },
      { path: 'series', element: <SeriesListPage /> },
      { path: 'series/:id', element: <SeriesPage /> },
      { path: 'quotes', element: <QuotesPage /> },
      { path: 'labels', element: <LabelsPage /> },
      { path: 'year', element: <YearPage /> },
      { path: 'view/bookcase/:id', element: <BookcaseViewPage /> },
      { path: 'book/new', element: <BookRoute /> },
      { path: 'book/:id', element: <BookRoute /> },
      { path: 'places', element: <PlacesPage /> },
      { path: 'place/:id', element: <PlacePage /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
