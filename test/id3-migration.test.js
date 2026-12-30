const {test} = require('node:test')
const assert = require('node:assert/strict')
const {parseBuffer} = require('music-metadata')
const {buildId3v23} = require('../src/server/id3-migration')
const {tagLength} = require('../src/server/tags')

function tag(version,fields) {
  const frames=fields.map(([id,value,flags=0])=>{
    const body=Buffer.isBuffer(value) ? value : Buffer.from(value)
    const header=Buffer.alloc(version===2 ? 6 : 10)
    header.write(id)
    if (version===2) header.writeUIntBE(body.length,3,3)
    else {
      header.writeUInt32BE(body.length,4)
      header[8]=flags
    }
    return Buffer.concat([header,body])
  })
  const data=Buffer.concat(frames)
  assert.ok(data.length<128)
  return Buffer.concat([Buffer.from([73,68,51,version,0,0,0,0,0,data.length]),data])
}

async function read(tag) {
  assert.equal(tag[3],3)
  assert.equal(tagLength(tag),tag.length)
  return (await parseBuffer(tag,{mimeType:'audio/mpeg'},{id3v23Separator:''})).common
}

test('ID3v1.1 migrates title, track, year, comment and genre in either encoding',async ()=>{
  const footer=Buffer.alloc(128)
  footer.write('TAGBjörk',0,'latin1')
  footer.write('1995',93)
  footer.write('Text',97)
  footer[126]=5
  footer[127]=17
  const original=Buffer.from(footer)
  for (const encoding of ['unicode','latin1']) {
    const result=buildId3v23([],footer,encoding,'track.mp3')
    assert.equal(result[20],encoding==='unicode' ? 1 : 0)
    if (encoding==='unicode') assert.equal(result.readUInt16LE(21),0xfeff)
    const metadata=await read(result)
    assert.equal(metadata.title,'Björk')
    assert.equal(metadata.comments[0].text,'Text')
    assert.equal(metadata.trackNumber,5)
    assert.equal(metadata.year,1995)
    assert.deepEqual(metadata.genres,['Rock'])
    assert.deepEqual(buildId3v23([result],footer,encoding,'track.mp3'),result)
  }
  assert.deepEqual(footer,original)
})

test('ID3v2.2 migrates mapped frames and PIC artwork without changing image bytes',async ()=>{
  const image=Buffer.from([255,216,255,224,0,16,74,70,73,70,0,1,255,217])
  const v22=tag(2,[['TT2','\0Track'],['TP1','\0AC/DC'],['TAL','\0Album'],
    ['PIC',Buffer.concat([Buffer.from('\0JPG\x03Cover\0'),image])]])
  const result=buildId3v23([v22],undefined,'unicode','track.mp3')
  const metadata=await read(result)
  assert.equal(metadata.title,'Track')
  assert.equal(metadata.artist,'AC/DC')
  assert.equal(metadata.album,'Album')
  assert.deepEqual(Buffer.from(metadata.picture[0].data),image)
  assert.equal(metadata.picture[0].description,'Cover')
  assert.equal(metadata.picture[0].format,'image/jpeg')
  assert.deepEqual(buildId3v23([result],undefined,'unicode','track.mp3'),result)
})

test('v2.4 text, date and private data survive normalization, with lossless checks',async ()=>{
  const v24=tag(4,[['TIT2','\x03Привет\0',0x20],['TDRC','\x032024-02-29'],['PRIV','owner\0data'],
    ['TXXX','\x03Label\0Value'],['COMM','\x03eng\0English comment']])
  const result=buildId3v23([v24],undefined,'unicode','track.mp3')
  assert.equal(result[18],0x40)
  assert.ok(result.includes(Buffer.from('owner\0data')))
  const metadata=await read(result)
  assert.equal(metadata.title,'Привет')
  assert.equal(metadata.year,2024)
  assert.equal(metadata.comments[0].text,'English comment')
  assert.deepEqual(buildId3v23([result],undefined,'unicode','track.mp3'),result)
  assert.throws(()=>buildId3v23([v24],undefined,'latin1','track.mp3'),/ISO-8859-1/)
})

test('ambiguous tags, unsupported frames, malformed text and damaged framing stop migration',()=>{
  const migrate=(...headers)=>buildId3v23(headers,undefined,'unicode','track.mp3')
  const first=tag(3,[['TIT2','\0Original']])
  const second=tag(4,[['TIT2','\x03Different']])
  assert.throws(()=>migrate(first,second),/Conflicting TIT2/)
  const footer=Buffer.alloc(128)
  footer.write('TAGOther')
  assert.throws(()=>buildId3v23([first],footer,'unicode','track.mp3'),/Conflicting ID3v1/)
  assert.throws(()=>migrate(tag(2,[['XYZ','\0value']])),/XYZ/)
  assert.throws(()=>migrate(tag(3,[['TIT2','\x01missing BOM']])),/Invalid text/)
  assert.throws(()=>migrate(tag(4,[['TPE1','\x03A\0B']])),/Multiple values/)
  assert.throws(()=>migrate(tag(4,[['TIT2','\x03🎸']])),/outside ID3v2.3/)
  assert.throws(()=>migrate(tag(4,[['TDRC','\x032024-12']])),/full TDRC/)
  assert.throws(()=>migrate(tag(4,[['TIT2','\x03Invalid',16]])),/frame flags/)
  const corrupt=Buffer.from(first)
  corrupt[17]=90
  assert.throws(()=>migrate(corrupt),/frame size/)
  assert.throws(()=>migrate(first.subarray(0,15)),/header or size/)
  assert.throws(()=>migrate(),/No supported/)
})
