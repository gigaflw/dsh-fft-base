/**
 * 上游数组 → 明细行。两个渲染平面共用，免得同一个载荷在两个平面上口径不同。
 *
 * 标量元素是数据（交易日序列、代码清单），包成 `{ value }` 一行；`null`、
 * `undefined` 与空白字符串不是数据，跳过——否则会渲染出一行空内容，或者让
 * 「1 条空串」冒充一条数据。
 * @module @dsh-ft/dsh-fft-ftshare/rows
 */

import { isRecord } from './errors.js'

/**
 * 把数组元素当成一行。
 * @param value - 数组。
 * @returns 行。
 */
export function rowsOf(value: unknown[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = []
  for (const item of value) {
    if (isRecord(item)) {
      rows.push(item)
      continue
    }
    if (item === null || item === undefined) continue
    if (typeof item === 'string' && item.trim() === '') continue
    rows.push({ value: item })
  }
  return rows
}
