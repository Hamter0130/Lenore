// electron-builder afterPack hook: apply Electron fuses for EVS VMP signing.
//
// Runs after the app directory is packed but BEFORE code signing and the
// afterSign EVS VMP hook. Flipping fuses rewrites the Electron executable, so
// it must happen before both Authenticode signing and castlabs VMP signing
// (otherwise the signature covers a stale binary and Widevine playback rejects
// the build).
//
// castlabs EVS (free tier, ECS v35+) only accepts a fixed fuse set. A binary
// with any other fuse combination is rejected by the signing service with
// "ValidityError: Binary signature denied". Keep this list exactly aligned with
// the supported set from the castlabs FAQ:
//   RunAsNode=off, EnableCookieEncryption=on,
//   EnableNodeOptionsEnvironmentVariable=off, EnableNodeCliInspectArguments=off,
//   EnableEmbeddedAsarIntegrityValidation=on, OnlyLoadAppFromAsar=on,
//   LoadBrowserProcessSpecificV8Snapshot=off,
//   GrantFileProtocolExtraPrivileges=on.
// Fuses outside this set (e.g. WasmTrapHandlers) must stay at their defaults.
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
    `  [fuses] applying EVS-supported fuse set (RunAsNode off, Node inspect/NODE_OPTIONS off, cookie encryption on, embedded asar integrity + asar-only loading on) on ${executablePath}`
  )
  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: true
  })
  console.log('  [fuses] fuse wire updated before signing/VMP')
}

exports.afterPack = exports.default
