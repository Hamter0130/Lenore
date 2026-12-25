// electron-builder afterSign hook: optional castlabs EVS VMP signing.
//
// Widevine services that enforce VMP (e.g. production streaming sites) reject
// the development VMP signature shipped with the public castlabs ECS builds.
// EVS (https://github.com/castlabs/electron-releases/wiki/EVS) issues a
// production VMP signature for the packaged application directory.
//
// This hook is strictly opt-in so unsigned dev builds are never affected:
//
//   - It only runs when LENORE_EVS_VMP=1 is set in the environment.
//   - It needs Python 3.7+ with `python -m pip install --upgrade castlabs-evs`
//     and a signed-in EVS account (`python -m castlabs_evs.account signup`
//     once, then `reauth` when the monthly tokens expire). Credentials can be
//     supplied non-interactively through EVS_ACCOUNT_NAME / EVS_PASSWD.
//   - On Windows the VMP signature must be applied AFTER Authenticode code
//     signing (macOS is the opposite: before codesign). electron-builder runs
//     afterSign hooks after the app directory has been signed, which is the
//     right spot for Windows. Without a code-signing certificate this hook
//     still runs (electron-builder logs a sign pass for the unpacked app).
//   - Linux has no VMP and is skipped.
//
// Manual equivalent (from the project root, after `npm run package`):
//   python -m castlabs_evs.vmp --no-ask sign-pkg dist/win-unpacked
// (or simply: python -m castlabs_evs.vmp sign-pkg dist\win-unpacked)
//
// Optional overrides:
//   LENORE_EVS_PYTHON  Python executable to use (default: "python")
//   LENORE_EVS_PERSISTENT=1  request a persistent-download signature (not
//                            needed for streaming-only apps; browser CDM has
//                            no persistent licenses since ECS v42)
'use strict'

const { execFileSync } = require('node:child_process')

const ENABLE_FLAG = 'LENORE_EVS_VMP'

exports.default = async function evsVmpAfterSign(context) {
  const log = (msg) => console.log(`  • [evs-vmp] ${msg}`)
  const platform = context && context.electronPlatformName

  if (platform === 'linux') {
    log('skipped: VMP/EVS signing is not available on Linux')
    return
  }

  if (process.env[ENABLE_FLAG] !== '1') {
    log(`skipped: set ${ENABLE_FLAG}=1 to VMP-sign this build with castlabs EVS (see scripts/evs-vmp-after-sign.cjs)`)
    return
  }

  const appOutDir = context.appOutDir
  if (!appOutDir) {
    throw new Error(`[evs-vmp] ${ENABLE_FLAG}=1 but the hook received no appOutDir`)
  }

  const python = process.env.LENORE_EVS_PYTHON || 'python'
  // --no-ask / EVS_NO_ASK=1 make missing credentials fail fast instead of waiting on stdin.
  const args = ['-m', 'castlabs_evs.vmp', '--no-ask', 'sign-pkg']
  if (process.env.LENORE_EVS_PERSISTENT === '1') args.push('--persistent')
  args.push(appOutDir)

  log(`signing ${appOutDir} via: ${python} ${args.join(' ')}`)
  try {
    execFileSync(python, args, {
      stdio: 'inherit',
      env: { ...process.env, EVS_NO_ASK: '1' }
    })
  } catch (e) {
    throw new Error(
      `[evs-vmp] VMP signing failed (${e && e.message}). ` +
        'Ensure Python + castlabs-evs are installed (`python -m pip install --upgrade castlabs-evs`) ' +
        'and an EVS account is signed in (`python -m castlabs_evs.account reauth`). ' +
        'Re-run with LENORE_EVS_VMP unset to build without VMP signing.'
    )
  }
  log('VMP signing finished')
}

exports.afterSign = exports.default
