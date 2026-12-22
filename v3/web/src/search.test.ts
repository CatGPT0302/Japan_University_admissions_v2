import { expect, it } from 'vitest'
import { finder } from './search'
import type { Unit } from './types'

const unit = (faculty: string, ...departments: string[]) =>
  ({ university: { name: '慶應義塾大学' }, program: { faculty, departments } }) as unknown as Unit

it.each([
  ['经济', '経済学部', true], ['经营', '経営学部', true], ['旅游', '観光学部', true], ['体育', 'スポーツ健康学部', true],
  ['国际', '国際文化学部', true], ['社会学', '社会学部', true], ['庆应', '法学部', true], ['经济', '法学部', false], ['文学', '文学部', true],
])('%s finds %s: %s', (query, faculty, found) => {
  expect(finder(query)!(unit(faculty, '学科'))).toBe(found)
})

it('looks at departments, and an empty query filters nothing', () => {
  expect(finder('心理')!(unit('文学部', '英文学科', '心理学科'))).toBe(true)
  expect(finder('  ')).toBeNull()
})
