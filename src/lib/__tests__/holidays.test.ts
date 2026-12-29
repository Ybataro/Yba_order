import { describe, expect, it } from 'vitest'
import { getDayType } from '../holidays'

// 訂貨建議量用 getDayType 把歷史日子分群：國定假日算錯，樣本就分錯群
function holidaysOf(year: number): string[] {
  const out: string[] = []
  for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10)
    if (getDayType(s) === 'holiday') out.push(s)
  }
  return out
}

describe('國定假日（人事行政總處 115、116 年辦公日曆表）', () => {
  it('2026 共 22 天，中秋節是 9/25 不是 10/5，元旦沒有補假', () => {
    expect(holidaysOf(2026)).toHaveLength(22)
    expect(getDayType('2026-09-25')).toBe('holiday')
    expect(getDayType('2026-10-05')).toBe('weekday')
    expect(getDayType('2026-01-02')).toBe('weekend') // 週五，非國定假日
  })
  it('2026 春節是 2/16 除夕～2/20，小年夜 2/15（週日）不另算假日', () => {
    for (const d of ['2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20']) expect(getDayType(d)).toBe('holiday')
    expect(getDayType('2026-02-14')).toBe('weekend')
  })
  it('2026 補假：228（2/27）、國慶（10/9）', () => {
    expect(getDayType('2026-02-27')).toBe('holiday')
    expect(getDayType('2026-10-09')).toBe('holiday')
  })
  it('2027 共 24 天，春節 2/4～2/10 連休 7 天，年底 12/31 為 2028 元旦補假', () => {
    expect(holidaysOf(2027)).toHaveLength(24)
    for (const d of ['2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-02-10']) expect(getDayType(d)).toBe('holiday')
    expect(getDayType('2027-02-11')).toBe('weekday') // 週四，恢復上班
    expect(getDayType('2027-12-31')).toBe('holiday')
  })
  it('2027 平常日不受影響（週五仍是旺日 weekend、週二仍是 weekday）', () => {
    expect(getDayType('2027-03-12')).toBe('weekend')
    expect(getDayType('2027-03-09')).toBe('weekday')
  })
})
