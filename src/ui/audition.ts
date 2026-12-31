interface Media {
  paused:boolean
  ended:boolean
  volume?:number
  pause:()=>void
  play:()=>Promise<void>
}

export function auditionController(report:(mode:string)=>void) {
  let main:Media|undefined
  let audition:Media|undefined
  let resume = false
  let volume = 1

  function end(source?:Media,resumeMain=true) {
    if (!audition || (source && source!==audition)) return
    audition.pause()
    audition = undefined
    const previous = main
    const shouldResume = resume && resumeMain && previous && !previous.ended
    resume = false
    report('')
    if (shouldResume) void previous.play().catch(()=>{})
  }

  return {
    setMain(media:Media|undefined) {
      if (main!==media) end(undefined,false)
      main = media
      if (main) main.volume=volume
    },
    begin(media:Media,label:string) {
      if (audition===media) return
      if (!audition) {
        resume = !!main && !main.paused && !main.ended
        main?.pause()
      } else audition.pause()
      audition = media
      audition.volume=volume
      report(label)
    },
    setVolume(next:number) {
      volume=next
      if (main) main.volume=next
      if (audition) audition.volume=next
    },
    end,
    invalidate() {
      end(undefined,false)
      main?.pause()
    }
  }
}
