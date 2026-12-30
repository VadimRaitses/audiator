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

export async function moveExclusive(source:string,target:string,directory=false) {
  if (process.platform==='win32') {
    // File.Move and Directory.Move refuse to replace an existing destination, including on exFAT.
    await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'; [IO."+(directory?'Directory':'File')+"]::Move($env:AUDIATOR_FROM,$env:AUDIATOR_TO)"],
      {windowsHide:true,env:{...process.env,AUDIATOR_FROM:source,AUDIATOR_TO:target}})
  } else if (process.platform==='darwin') {
    // BSD mv treats an unexpectedly created target directory as a container.
    // Foundation keeps the destination exact and refuses existing files and folders.
    const script = `
      ObjC.import('Foundation')
      function run(paths) {
        if (!$.NSFileManager.defaultManager.moveItemAtPathToPathError(paths[0],paths[1],null))
          throw Error('Cannot move to this destination. Check permissions and existing files.')
      }`
    await run('/usr/bin/osascript',['-l','JavaScript','-e',script,source,target])
  } else await run('/bin/mv',['-nT',source,target])
}
