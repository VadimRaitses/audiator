export const audioFormats = ['mpc','mpp','mp+','ogg','oga','opus','flac','wav','wave','aiff','aif','m4a','aac','wma','ape','wv','alac','tta','dsf','dff','mp2','ac3','dts']
export function convertible(name:string) {
  const dot = name.lastIndexOf('.')
  return dot>0 && audioFormats.includes(name.slice(dot+1).toLowerCase())
}

const mimeTypes = new Map(Object.entries({
  mp3:'audio/mpeg',flac:'audio/flac',wav:'audio/wav',wave:'audio/wav',
  m4a:'audio/mp4',alac:'audio/mp4',aac:'audio/aac',ape:'audio/ape',
  ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg',dsf:'audio/x-dsf',dff:'audio/x-dff',
  aif:'audio/aiff',aiff:'audio/aiff',wma:'audio/x-ms-wma',mp2:'audio/mpeg',
  ac3:'audio/ac3',dts:'audio/vnd.dts'
}))

export function audioMime(name:string) {
  const ext = /\.([^.\/]+)$/.exec(name)?.[1].toLowerCase()
  return ext && mimeTypes.get(ext)
}

export function editableTags(name:string) {
  return /\.(mp3|flac)$/i.test(name)
}
