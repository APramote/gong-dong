import type { Book } from '../db/types'

/** ภาษาที่เลือกได้ (รหัส ISO 639-1) — 'other' คือภาษาอื่น */
export const LANGUAGES = [
  ['th', 'ไทย'],
  ['en', 'อังกฤษ'],
  ['ja', 'ญี่ปุ่น'],
  ['zh', 'จีน'],
  ['ko', 'เกาหลี'],
  ['fr', 'ฝรั่งเศส'],
  ['de', 'เยอรมัน'],
  ['other', 'ภาษาอื่น'],
] as const

const CODES = new Set<string>(LANGUAGES.map(([c]) => c))

/** ทำรหัสภาษาจาก AI หรือไฟล์ให้อยู่ในรายการ (ไม่รู้จัก = ภาษาอื่น, ว่าง = ไม่ระบุ) */
export function normalizeLanguage(v: unknown): string {
  // ใช้คำแรกก่อนขีด เช่น en-US → en, zh_TW → zh
  const s = typeof v === 'string' ? v.trim().toLowerCase().split(/[-_\s(]/)[0] : ''
  if (!s || UNKNOWN.has(s)) return ''
  if (CODES.has(s)) return s
  return ALIASES[s] ?? 'other'
}

/** คำตอบที่แปลว่าไม่รู้: ถือว่าไม่ระบุ (ให้เดาจากชื่อเรื่องต่อได้) */
const UNKNOWN = new Set(['unknown', 'und', 'n/a', 'na', 'none', 'null', '?', 'ไม่ทราบ', 'ไม่ระบุ'])

/** รหัสสามตัวอักษรและชื่อภาษาที่ AI มักตอบมา */
const ALIASES: Record<string, string> = {
  tha: 'th', thai: 'th', ไทย: 'th',
  eng: 'en', english: 'en', อังกฤษ: 'en',
  jpn: 'ja', jp: 'ja', japanese: 'ja', ญี่ปุ่น: 'ja',
  zho: 'zh', chi: 'zh', cn: 'zh', chinese: 'zh', mandarin: 'zh', จีน: 'zh',
  kor: 'ko', kr: 'ko', korean: 'ko', เกาหลี: 'ko',
  fra: 'fr', fre: 'fr', french: 'fr', ฝรั่งเศส: 'fr',
  deu: 'de', ger: 'de', german: 'de', เยอรมัน: 'de',
}

/** เดาภาษาจากตัวอักษรในชื่อเรื่อง: มีอักษรไทย = ไทย ฮันกึล = เกาหลี คานะ = ญี่ปุ่น อักษรจีน = จีน อักษรละติน = อังกฤษ */
export function guessLanguage(title: string): string {
  if (/[฀-๿]/.test(title)) return 'th'
  if (/[가-힯]/.test(title)) return 'ko'
  if (/[぀-ヿ]/.test(title)) return 'ja'
  if (/[一-鿿]/.test(title)) return 'zh'
  if (/[A-Za-z]/.test(title)) return 'en'
  return ''
}

/** ภาษาของเล่ม: ที่ผู้ใช้หรือ AI ระบุไว้ ไม่มีก็เดาจากชื่อเรื่อง */
export const languageOf = (b: Pick<Book, 'language' | 'title'>) => b.language || guessLanguage(b.title)

export const languageName = (code: string) => LANGUAGES.find(([c]) => c === code)?.[1] ?? ''
