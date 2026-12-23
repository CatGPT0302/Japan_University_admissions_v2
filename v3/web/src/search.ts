import type { Unit } from './types'

/** Simplified characters and the Japanese ones used in faculty and department names, pairwise. */
const PAIRS = '经経济済营営际際关関观観环環艺芸术術设設计計机機电電气気应応报報传伝统統现現语語国國医醫药薬农農业業产産图図书書历歴创創综総动動战戦线線网網络絡变変实実验験场場护護质質贸貿发発乐楽数數学學会會体體险険运運养養儿児题題类類号號单単连連认認识識说説论論读読观観华華东東广広庆慶'
const TO_JA = new Map<string, string>()
for (let i = 0; i + 1 < PAIRS.length; i += 2) TO_JA.set(PAIRS[i], PAIRS[i + 1])
TO_JA.set('应', '応').set('應', '応').set('义', '義') // 應 also appears in a university's own name
// These are written the same in both, or the Japanese name keeps the short form.
for (const c of '国数学会体') TO_JA.delete(c)

/** What a student would type in Chinese, and how the guidelines say it. */
const ALIAS: Record<string, string[]> = {
  旅游: ['観光'], 体育: ['スポーツ'], 运动: ['スポーツ'], 设计: ['デザイン'], 计算机: ['情報', 'コンピュータ'], 信息: ['情報'], 编程: ['情報', 'コンピュータ'],
  电脑: ['情報', 'コンピュータ'], 职业: ['キャリア'], 金融: ['ファイナンス', '経済'], 会计: ['会計'], 市场: ['市場', 'マーケティング'], 营销: ['マーケティング'], 管理: ['経営', '管理'],
  媒体: ['メディア'], 传媒: ['メディア'], 新闻: ['メディア'], 外语: ['コミュニケーション', '国際'], 交流: ['コミュニケーション', '交流'], 法语: ['フランス'], 日语: ['日本文'],
  社区: ['コミュニティ'], 数据: ['データ', '情報'], 哲学: ['哲学'], 工科: ['工学', '理工'], 理科: ['理学', '理工'], 贸易: ['商', '国際経済'],
}

const ja = (s: string) => [...s.toLowerCase().replace(/\s/g, '')].map((c) => TO_JA.get(c) ?? c).join('')

export function finder(query: string): ((u: Unit) => boolean) | null {
  const q = query.trim()
  if (!q) return null
  const words = [ja(q), ...(ALIAS[q] ?? [])].map((w) => w.toLowerCase())
  return ({ program: p, university: u }) => {
    const text = ja([u.name, p.faculty, ...p.departments].join(' '))
    return words.some((w) => text.includes(ja(w)))
  }
}
