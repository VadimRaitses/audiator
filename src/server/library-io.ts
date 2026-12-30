// Let interactive folder reads take priority over background audio analysis.
let readers = 0
let ready:Promise<void>|undefined
let release:(()=>void)|undefined

export async function withLibraryRead<T>(read:()=>Promise<T>):Promise<T> {
  if (readers++===0) ready = new Promise(resolve=>{release = resolve})
  try { return await read() }
  finally {
    if (--readers===0) {
      release?.()
      ready = undefined
      release = undefined
    }
  }
}

export function waitForLibraryRead(signal?:AbortSignal) {
  signal?.throwIfAborted()
  if (ready) return wait()

  async function wait() {
    while (ready) {
      if (!signal) await ready
      else {
        const pending = ready
        await new Promise<void>((resolve,reject)=>{
          const abort = () => reject(signal.reason)
          signal.addEventListener('abort',abort,{once:true})
          void pending.then(()=>{
            signal.removeEventListener('abort',abort)
            resolve()
          })
        })
      }
      signal?.throwIfAborted()
    }
  }
}
