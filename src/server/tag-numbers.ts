import type { Patch } from '../model'

export function validateNumbers({year,trackNumber}:Patch) {
  if (year!==undefined && !/^[1-9]\d{3}$/.test(year)) throw Error('Use a four-digit year.')
  if (trackNumber!==undefined && !/^[1-9]\d{0,3}$/.test(trackNumber))
    throw Error('Use a track number from 1 to 9999.')
}

export function checkDate(year:string,month:number,day:number) {
  if (month<1 || month>12 || day<1 || day>new Date(Date.UTC(Number(year),month,0)).getUTCDate())
    throw Error('The existing date is invalid in the selected year.')
}

// Replace only the selected part of an existing timestamp or number/total pair.
export function withYear(date:string, year:string) {
  if (!date) return year
  const parts = /^\d{4}(?:-(\d{2})(?:-(\d{2})(?:[T ]\d[\d:.+Z-]*)?)?)?$/.exec(date)
  if (!parts) throw Error('Cannot safely preserve the existing date.')
  checkDate(year,Number(parts[1] ?? 1),Number(parts[2] ?? 1))
  return year + date.slice(4)
}

export function withTrackNumber(track:string, number:string) {
  if (!track) return number
  const parts = /^\d+(\/\d+)?$/.exec(track)
  if (!parts) throw Error('Cannot safely preserve the existing track total.')
  return number + (parts[1] ?? '')
}
