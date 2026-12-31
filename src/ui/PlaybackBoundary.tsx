import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { auditionController } from './audition'

const context = createContext<{controller:ReturnType<typeof auditionController>,mode:string}|undefined>(undefined)

export function PlaybackBoundary({workspace,session,children}:{workspace:string,session:string,children:ReactNode}) {
  const [mode,setMode] = useState('')
  const [controller] = useState(()=>auditionController(setMode))
  const previous = useRef({workspace,session})
  useLayoutEffect(()=>{
    if (session!==previous.current.session) controller.invalidate()
    else if (workspace!==previous.current.workspace) controller.end()
    previous.current={workspace,session}
  },[workspace,session,controller])
  return <context.Provider value={{controller,mode}}>{children}</context.Provider>
}

export function useAudition() {
  return useContext(context)
}
