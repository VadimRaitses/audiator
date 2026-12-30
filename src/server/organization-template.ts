import path from 'node:path'
import type { Track } from '../model'
import { organizationFields, type OrganizationRequest } from '../organization'

const reserved = /[\x00-\x1f\x7f<>:"/\\|?*]/g
const placeholder = /\{([A-Za-z]+)\}/g
const extension = '.{Extension}'

function validateSegment(part:string) {
  if (!part || part.startsWith('.') || part.trim()!==part || part.endsWith('.') ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part) || Buffer.byteLength(part)>255)
    throw Error('Unsafe or overly long name.')
  return part
}

export function compileTemplate({mode='files',folderTemplate,fileTemplate}:Extract<OrganizationRequest,{kind:'preview'}>) {
  if (!['files','folders'].includes(mode) || typeof folderTemplate!=='string' || typeof fileTemplate!=='string' ||
      folderTemplate.length>1024 || fileTemplate.length>512) throw Error('Invalid naming template.')
  const parts = folderTemplate ? folderTemplate.split('/') : []
  if (mode==='folders') {
    if (parts.length!==1) throw Error('Enter one folder name without slashes.')
  } else {
    if (!fileTemplate.endsWith(extension) || fileTemplate===extension) throw Error('End the filename with .{Extension}.')
    parts.push(fileTemplate)
  }
  for (const [index,part] of parts.entries()) {
    const literal = part.replace(placeholder,(_,field,offset)=>{
      if (!organizationFields.some(name=>name===field)) throw Error('Unknown field {'+field+'}.')
      if (field==='Extension' && (mode==='folders' || index!==parts.length-1 || offset!==part.length-extension.length+1))
        throw Error('Use {Extension} only at the end of a filename.')
      return 'x'
    })
    if (literal.match(reserved) || /[{}]/.test(literal)) throw Error('Invalid characters or incomplete field in template.')
    validateSegment(literal)
  }
  return (row:Track)=>{
    const ext = path.posix.extname(row.name)
    const values = {Artist:row.artist,Album:row.album,Genre:row.genre,Year:row.year,
      Title:row.titleMissing ? undefined : row.title,TrackNumber:row.trackNumber?.padStart(2,'0'),
      Filename:path.posix.basename(row.name,ext),Extension:ext.slice(1)}
    return parts.map(part=>validateSegment(part.replace(placeholder,(_,field:keyof typeof values)=>{
      const value = values[field]?.trim()
      if (!value) throw Error('Missing '+field+' tag.')
      return value.replace(reserved,'-')
    }).normalize())).join('/')
  }
}
