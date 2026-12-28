// electron-builder afterPack hook: disable dangerous Electron fuses.
//
// Runs after the app directory is packed but BEFORE code signing and the
// afterSign EVS VMP hook. Flipping fuses rewrites the Electron executable, so
// it must happen before both Authenticode signing and castlabs VMP signing
// (otherwise the signature covers a stale binary and Widevine playback rejects
// the build).
'use strict'

const path = require('node:path')

exports.default = async function applyElectronFuses(context) {
  const { flipFuses, FuseVersion, FuseV1Options } = await import('@electron/fuses')
  const platform = context.electronPlatformName
  const executableName =
    context.packager.executableName || context.packager.appInfo.productFilename
  let executablePath
  if (platform === 'win32') {
    executablePath = path.join(context.appOutDir, `${executableName}.exe`)
  } else if (platform === 'darwin') {
    const appName = `${context.packager.appInfo.productFilename}.app`
    executablePath = path.join(context.appOutDir, appName, 'Contents', 'MacOS', executableName)
  } else {
    executablePath = path.join(context.appOutDir, executableName)
  }

  console.log(
    `  [fuses] disabling RunAsNode, Node CLI inspect arguments, and EnableNodeOptionsEnvironmentVariable (strips NODE_OPTIONS) on ${executablePath}`
  )
  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false
  })
  console.log('  [fuses] fuse wire updated before signing/VMP')
}

exports.afterPack = exports.default
