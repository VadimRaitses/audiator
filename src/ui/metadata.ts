import { fields, type Patch, type Track } from '../model'

// A missing tag contributes no value. Two different values make a field ambiguous.
export function sharedMetadata(rows: Track[]): Patch {
  const shared: Patch = {}
  for (const key of fields) {
    const values = new Set<string>()
    for (const row of rows) {
      const value = row[key]?.trim()
      if (value) values.add(value)
      if (values.size > 1) break
    }
    if (values.size === 1) shared[key] = [...values][0]
  }
  return shared
}

// Only submit explicit changes, never the values displayed for reference.
export function pendingEdits(draft: Patch, rows: Track[]): Patch {
  const patch: Patch = {}
  for (const key of fields) {
    const value = draft[key]?.trim()
    if (value && rows.some(row => row[key] !== value)) patch[key] = value
  }
  return patch
}
