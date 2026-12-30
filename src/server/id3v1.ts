import type { Patch } from '../model'
import { genres } from '../genres'
import { validateNumbers } from './tag-numbers'

const decoder = new TextDecoder('windows-1251')
const bytes = new Map<string,number>()
for (let i=0; i<256; i++) bytes.set(decoder.decode(Uint8Array.of(i)),i)

// ID3v1 has no encoding marker. Use Cyrillic filenames or a run of
// misdecoded Russian letters as evidence, leaving ordinary Latin text alone.
export function legacyText(value:string | undefined, path:string) {
  if (!value || /[^\x00-\xff]/.test(value)) return value
  if (!/[А-Яа-яЁё]/.test(path) && !/[À-ÿ]{3}/.test(value)) return value
  return decoder.decode(Buffer.from(value,'latin1'))
}

function encode(value:string, path:string) {
  const text = value.normalize('NFC')
  const russian = /[А-Яа-яЁё]/.test(text)
  const result = Buffer.alloc(30)
  if (text.length>30) throw Error('ID3v1 title, artist and album are limited to 30 bytes each.')
  for (let i=0;i<text.length;i++) {
    const byte = russian ? bytes.get(text[i]) : text.charCodeAt(i)
    if (byte === undefined || byte>255) throw Error('Text cannot be represented in ID3v1.')
    result[i] = byte
  }
  if (legacyText(result.toString('latin1',0,text.length),path) !== text)
    throw Error('Ambiguous ID3v1 encoding. Use a Cyrillic filename or ASCII text.')
  return result
}

export function editLegacy(original:Buffer, patch:Patch, path:string) {
  if (original.length !== 128 || original.toString('latin1',0,3)!=='TAG')
    throw Error('No existing ID3v1 or ID3v2 tag. File unchanged.')
  validateNumbers(patch)
  const updated = Buffer.from(original)
  if (patch.title) encode(patch.title,path).copy(updated,3)
  if (patch.artist) encode(patch.artist,path).copy(updated,33)
  if (patch.album) encode(patch.album,path).copy(updated,63)
  if (patch.year) updated.write(patch.year,93,4,'ascii')
  if (patch.trackNumber) {
    // ID3v1.1 uses the final two comment bytes for a zero separator and track.
    if (original[125]!==0) throw Error('The ID3v1 comment occupies the track field. File unchanged.')
    if (Number(patch.trackNumber)>255) throw Error('ID3v1 track numbers are limited to 255.')
    updated[126] = Number(patch.trackNumber)
  }
  if (patch.genre) {
    const code = genres.indexOf(patch.genre)
    if (code < 0) throw Error('ID3v1 requires a standard genre name such as Rock or Metal.')
    updated[127] = code
  }
  return updated
}

// Older health snapshots lack ID3 frame provenance. Require a suspicious letter
// sequence before using the legacy decoder, even in a Cyrillic directory.
export function displayLegacyTags(row:{path:string,title:string,artist?:string,album?:string,genre?:string}) {
  if (!/\.mp3$/i.test(row.path)) return
  for (const field of ['title','artist','album','genre'] as const) {
    const value=row[field]
    if (!value || !/[À-ÿ]{2}/.test(value)) continue
    const decoded=legacyText(value,row.path)
    if (decoded && decoded!==value && !decoded.includes('\uFFFD')) row[field]=decoded
  }
}
