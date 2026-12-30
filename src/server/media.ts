import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import type { ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { parseFile } from 'music-metadata'
import type { Track } from '../model'

export const mediaInput = ['-v','error','-protocol_whitelist','file','-format_whitelist',
  'flac,wav,aiff,mov,mp4,m4a,3gp,3g2,mj2,aac,ape,ogg,dsf,iff,dsdiff,asf,mp3,ac3,dts']

export async function mediaTags(file:string):Promise<Omit<Track,'name'>> {
  try {
    const {common,format} = await parseFile(file)
    if (!format.container || !format.codec) throw Error('Unrecognized audio')
    if (/\.flac$/i.test(file) && format.container!=='FLAC') throw Error('Expected native FLAC')
    return {duration:format.duration,bitrate:format.bitrate,hasEmbeddedArtwork:!!common.picture?.length,title:common.title,artist:common.artist,album:common.album,
      year:common.year?.toString(),trackNumber:common.trackNumber?.toString(),
      genres:common.genres,genre:common.genres?.join(', ')}
  } catch (error) {
    // FFprobe also handles raw AAC, DTS and containers without a JS parser.
    if (/\.flac$/i.test(file)) throw error
    const data = await probeAudio(file).catch(()=>{throw error})
    if (!data.streams?.[0]?.codec_name) throw error
    const tags = Object.fromEntries(Object.entries(data.format?.tags ?? {}).map(([k,v])=>[k.toLowerCase(),String(v)]))
    const year = /^(\d{4})\b/.exec(tags.date ?? tags.year ?? '')?.[1]
    const track = Number((tags.track ?? tags.tracknumber)?.split('/')[0])
    return {duration:Number(data.format?.duration) || undefined,
      bitrate:Number(data.streams[0].bit_rate || data.format?.bit_rate) || undefined,title:tags.title,artist:tags.artist,album:tags.album,genre:tags.genre,
      year,trackNumber:Number.isSafeInteger(track) && track>0 ? String(track) : undefined,
      genres:tags.genre ? [tags.genre] : undefined}
  }
}

// Only used when the browser cannot decode the original. No file is created.
export async function previewAudio(file:string,res:ServerResponse) {
  const child = spawn('ffmpeg',['-nostdin',...mediaInput,'-i',file,'-map','0:a:0','-vn','-ac','2',
    '-ar','44100','-c:a','libmp3lame','-b:a','320k','-f','mp3','pipe:1'],{stdio:['ignore','pipe','ignore']})
  child.once('error',err=>child.stdout.destroy(err))
  res.setHeader('Content-Type','audio/mpeg')
  try { await pipeline(child.stdout,res) }
  finally { child.kill() }
}

export async function probeAudio(file:string) {
  const {stdout} = await promisify(execFile)('ffprobe',[...mediaInput,'-select_streams','a:0',
    '-show_entries','stream=codec_name,bit_rate,sample_rate,channels,bits_per_raw_sample:format=duration,bit_rate:format_tags=artist,album,title,genre,date,year,track,tracknumber',
    '-of','json',file],{timeout:15000})
  return JSON.parse(stdout)
}
