import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const run = promisify(execFile)

export function libraryPath(root:string,file:string,paths=path) {
  return paths.relative(root,file).split(paths.sep).join('/')
}

export async function chooseFolder() {
  if (process.platform==='win32') {
    const script = `
      Add-Type -AssemblyName System.Windows.Forms
      [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
      $picker = New-Object System.Windows.Forms.FolderBrowserDialog
      $picker.Description = 'Choose a music folder or mounted player'
      if ($picker.ShowDialog() -eq 'OK') { [Console]::Write($picker.SelectedPath) }`
    const {stdout} = await run('powershell.exe',['-NoProfile','-STA','-Command',script],{windowsHide:true})
    if (!stdout) throw Error('Folder selection cancelled')
    return stdout
  }
  const {stdout} = await run('osascript',['-e','POSIX path of (choose folder with prompt "Choose a music folder or mounted player")'])
  return stdout.trimEnd()
}

export async function moveExclusive(source:string,target:string) {
  if (process.platform==='win32') {
    // File.Move refuses to replace an existing destination, including on exFAT.
    await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'; [IO.File]::Move($env:AUDIATOR_FROM,$env:AUDIATOR_TO)"],
      {windowsHide:true,env:{...process.env,AUDIATOR_FROM:source,AUDIATOR_TO:target}})
  } else await run('/bin/mv',['-n',source,target])
}
