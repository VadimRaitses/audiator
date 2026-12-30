import { genres } from '../genres'
import { legacyText } from './id3v1'
import { checkDate } from './tag-numbers'

type Encoding = 'unicode' | 'latin1'
type Frame = {id:string, body:Buffer, status:number}
const maxTag = 32 * 1024 * 1024

const fromV22:Record<string,string> = {
  TT1:'TIT1', TT2:'TIT2', TT3:'TIT3', TAL:'TALB', TOT:'TOAL', TRK:'TRCK', TPA:'TPOS',
  TP1:'TPE1', TP2:'TPE2', TP3:'TPE3', TP4:'TPE4', TCM:'TCOM', TXT:'TEXT', TOL:'TOLY',
  TOA:'TOPE', TCO:'TCON', TYE:'TYER', TOR:'TORY', TDA:'TDAT', TIM:'TIME', TRD:'TRDA',
  TCR:'TCOP', TLA:'TLAN', TPB:'TPUB', TEN:'TENC', TSS:'TSSE', TLE:'TLEN', TBP:'TBPM',
  TKE:'TKEY', TFT:'TFLT', TMT:'TMED', TOF:'TOFN', TRC:'TSRC', TXX:'TXXX', COM:'COMM',
  ULT:'USLT', PIC:'APIC', WXX:'WXXX', WAF:'WOAF', WAR:'WOAR', WAS:'WOAS', WCM:'WCOM',
  WCP:'WCOP', WPB:'WPUB', CNT:'PCNT', UFI:'UFID', POP:'POPM'
}
const textIds = new Set([
  ...Object.values(fromV22).filter(id=>id.startsWith('T')), 'TDLY', 'TOWN', 'TRSN', 'TRSO', 'TSIZ'
])
const urlIds = new Set(['WCOM','WCOP','WOAF','WOAR','WOAS','WORS','WPAY','WPUB'])

function syncSize(bytes:Buffer) {
  if (bytes.length!==4 || bytes.some(byte=>byte>127)) throw Error('Invalid ID3 size.')
  return bytes.reduce((value,byte)=>value*128+byte,0)
}

function* frames(tag:Buffer):Generator<Frame> {
  const version=tag[3]
  if (tag.toString('latin1',0,3)!=='ID3' || ![2,3,4].includes(version) || tag[4] ||
      tag.length>maxTag || syncSize(tag.subarray(6,10))+10!==tag.length)
    throw Error('Invalid ID3 header or size.')
  // Some v2.4 writers set unsynchronisation even when no escapes are possible.
  if (tag[5] && !(version===4 && tag[5]===0x80 && !tag.includes(0xff,10)))
    throw Error('Unsupported ID3 tag flags. Review this file separately.')
  const header=version===2 ? 6 : 10
  for (let pos=10;pos<tag.length;) {
    if (!tag[pos] && tag.subarray(pos).every(byte=>!byte)) return
    const id=tag.toString('latin1',pos,pos+(version===2 ? 3 : 4))
    if (pos+header>tag.length || !/^[A-Z0-9]+$/.test(id)) throw Error('Damaged ID3 frame header.')
    const size=version===2 ? tag.readUIntBE(pos+3,3)
      : version===3 ? tag.readUInt32BE(pos+4) : syncSize(tag.subarray(pos+4,pos+8))
    if (!size || pos+header+size>tag.length) throw Error('Invalid '+id+' frame size.')
    const flags=version===2 ? 0 : tag[pos+8]
    if (version!==2 && (tag[pos+9] || (flags && flags!==(version===3 ? 0x40 : 0x20))))
      throw Error('Unsupported '+id+' frame flags.')
    pos+=header
    yield {id,body:tag.subarray(pos,pos+size),status:flags ? 0x40 : 0}
    pos+=size
  }
}

function encode(value:string,encoding:Encoding,id:string) {
  if (encoding==='latin1') {
    if (/[^\u0000-\u00ff]/.test(value)) throw Error(id+' cannot be represented in ISO-8859-1. Try Unicode.')
    return Buffer.from(value,'latin1')
  }
  // ID3v2.3 specifies UCS-2. Surrogate pairs need a later tag version.
  if (/[\ud800-\udfff]/.test(value)) throw Error(id+' contains characters outside ID3v2.3 Unicode.')
  return Buffer.from('\ufeff'+value,'utf16le')
}

function decode(data:Buffer,code:number,id:string) {
  if (!data.length) return ''
  try {
    let value:string
    if (code===0) value=data.toString('latin1')
    else {
      if (code===1 && (data.length<2 || ![0xfffe,0xfeff].includes(data.readUInt16BE())))
        throw Error('Missing byte order mark')
      const charset=code===3 ? 'utf-8' : code===2 || data[0]===0xfe ? 'utf-16be' : 'utf-16le'
      value=new TextDecoder(charset,{fatal:true,ignoreBOM:code!==1}).decode(data)
    }
    if (value.endsWith('\0')) value=value.slice(0,-1)
    if (!value.includes('\0')) return value
  } catch { throw Error('Invalid text encoding in '+id+'.') }
  throw Error('Multiple values in '+id+' need review.')
}

function split(data:Buffer,code:number,id:string) {
  const width=code===1 || code===2 ? 2 : 1
  for (let i=0;i+width<=data.length;i+=width) {
    if (data.readUIntBE(i,width)===0) return [data.subarray(0,i),data.subarray(i+width)]
  }
  throw Error('Missing separator in '+id+'.')
}

function picture(body:Buffer,version:number) {
  let mime:Buffer, rest:Buffer
  if (version===2) {
    const format=body.toString('latin1',1,4)
    if (format!=='JPG' && format!=='PNG' && format!=='-->') throw Error('Unsupported PIC image format.')
    mime=Buffer.from(format==='-->' ? format : 'image/'+(format==='JPG' ? 'jpeg' : 'png'))
    rest=body.subarray(4)
  } else [mime,rest]=split(body.subarray(1),0,'APIC')
  if (!mime.length || !rest.length || rest[0]>20) throw Error('Invalid APIC picture header.')
  return {prefix:Buffer.concat([mime,Buffer.from([0,rest[0]])]),rest:rest.subarray(1)}
}

function serialize({id,body,status}:Frame) {
  const header=Buffer.alloc(10)
  header.write(id)
  header.writeUInt32BE(body.length,4)
  header[8]=status
  return Buffer.concat([header,body])
}

export function buildId3v23(headers:readonly Buffer[],footer:Buffer|undefined,encoding:Encoding,name:string):Buffer {
  if (encoding!=='unicode' && encoding!=='latin1') throw Error('Choose an ID3v2.3 text encoding.')
  const output:Buffer[]=[]
  const unique=new Map<string,Buffer>()
  const values=new Map<string,string>()
  const marker=Buffer.from([encoding==='unicode' ? 1 : 0])
  let frameCount=0
  function add(id:string,body:Buffer,status:number,key:string|undefined) {
    const frame=serialize({id,body,status})
    if (key) {
      const prior=unique.get(key)
      if (prior && !prior.equals(frame)) throw Error('Conflicting '+id+' frames. Review the tags first.')
      if (prior) return
      unique.set(key,frame)
    }
    output.push(frame)
  }
  function text(id:string,value:string,status=0) {
    add(id,Buffer.concat([marker,encode(value,encoding,id)]),status,id)
    values.set(id,value)
  }

  for (const tag of headers) {
    const version=tag[3]
    for (const frame of frames(tag)) {
      // Match the metadata reader's entry limit before allocating output frames.
      if (++frameCount>100_000) throw Error('Too many ID3 frames. Review this file separately.')
      const {body,status}=frame
      const id=version===2 ? fromV22[frame.id] : frame.id
      if (urlIds.has(id) || ['PRIV','UFID','POPM','PCNT'].includes(id)) {
        if (id==='PCNT' && body.length<4) throw Error('Invalid ID3 play counter.')
        if (id==='UFID' || id==='POPM' || id==='PRIV') {
          const [owner,data]=split(body,0,id)
          if (!data.length || (id==='UFID' && (!owner.length || data.length>64)))
            throw Error('Invalid '+id+' frame.')
          add(id,body,status,id==='PRIV' ? undefined : id+':'+owner.toString('latin1'))
        } else add(id,body,status,id==='WOAR' || id==='WCOM' ? undefined : id)
        continue
      }
      const code=body[0]
      if (code>(version===4 ? 3 : 1)) throw Error('Unsupported encoding or frame in '+frame.id+'.')
      if (['TXXX','WXXX','COMM','USLT','APIC'].includes(id)) {
        const hasLanguage=id==='COMM' || id==='USLT'
        const {prefix,rest}=id==='APIC' ? picture(body,version) :
          {prefix:body.subarray(1,hasLanguage ? 4 : 1),rest:body.subarray(hasLanguage ? 4 : 1)}
        const [description,data]=split(rest,code,id)
        const label=decode(description,code,id)
        if (id==='APIC' && !data.length) throw Error('Empty APIC picture.')
        const content=id==='APIC' || id==='WXXX' ? data : encode(decode(data,code,id),encoding,id)
        const key=id+':'+(hasLanguage ? prefix.toString('latin1') : '')+':'+label
        add(id,Buffer.concat([marker,prefix,encode(label+'\0',encoding,id),content]),status,key)
        continue
      }
      if (version===4 && (id==='TDRC' || id==='TDOR')) {
        const date=decode(body.subarray(1),code,id)
        if (/^\d{4}$/.test(date)) text(id==='TDRC' ? 'TYER' : 'TORY',date,status)
        else if (id==='TDRC' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
          const [year,month,day]=date.split('-')
          checkDate(year,Number(month),Number(day))
          text('TYER',year,status)
          text('TDAT',day+month,status)
        } else throw Error('Cannot preserve the full '+id+' date in ID3v2.3.')
        continue
      }
      if (!textIds.has(id)) throw Error('Unsupported ID3 frame '+frame.id+'. Review this file separately.')
      let value=decode(body.subarray(1),code,id)
      if (version===4 && id==='TCON' && /^(\d+|RX|CR)$/.test(value)) value='('+value+')'
      text(id,value,status)
    }
  }

  if (footer) {
    const data=footer
    if (data.length!==128 || data.toString('latin1',0,3)!=='TAG') throw Error('Invalid ID3v1 footer.')
    function legacy(id:string,value:string) {
      if (!value) return
      const current=values.get(id)
      if (current===undefined) text(id,value)
      else if (current!==value && !(id==='TRCK' && Number(current.split('/')[0])===Number(value)) &&
        !(id==='TCON' && current==='('+data[127]+')'))
        throw Error('Conflicting ID3v1 and ID3v2 values for '+id+'.')
    }
    function field(start:number,end:number) {
      const raw=data.toString('latin1',start,end).replace(/[\0 ]+$/,'')
      if (raw.includes('\0')) throw Error('Ambiguous ID3v1 text. Review this file separately.')
      return legacyText(raw,name) ?? ''
    }
    legacy('TIT2',field(3,33))
    legacy('TPE1',field(33,63))
    legacy('TALB',field(63,93))
    legacy('TYER',field(93,97))
    const hasTrack=data[125]===0 && data[126]!==0
    if (hasTrack) legacy('TRCK',String(data[126]))
    legacy('TCON',genres[data[127]] ?? '')
    const comment=field(97,hasTrack ? 125 : 127)
    if (comment) {
      add('COMM',Buffer.concat([marker,Buffer.from('eng'),encode('\0',encoding,'COMM'),
        encode(comment,encoding,'COMM')]),0,'COMM:eng:')
    }
  }
  if (!output.length) throw Error('No supported ID3 metadata to migrate.')
  const used=10+output.reduce((total,frame)=>total+frame.length,0)
  const original=headers.reduce((total,tag)=>total+tag.length,0)
  const length=used<=original ? original : Math.min(used+1024,maxTag)
  if (length>maxTag || used>length) throw Error('ID3v2.3 tag exceeds 32 MiB.')
  const header=Buffer.from([73,68,51,3,0,0,0,0,0,0])
  let size=length-10
  for (let i=9;i>=6;i--) {
    header[i]=size & 127
    size>>>=7
  }
  return Buffer.concat([header,...output],length)
}
