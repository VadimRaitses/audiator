export function filenameTitle(name:string) {
  return name.split('/').pop()!.replace(/\.(mp3|flac)$/i,'').normalize('NFC')
}

