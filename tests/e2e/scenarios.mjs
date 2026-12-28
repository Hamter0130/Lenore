// Aggregated real-app E2E scenarios (design §10).
import { CORE_SCENARIOS } from './scenarios-core.mjs'
import { VAULT_SCENARIOS } from './scenarios-vault.mjs'
import { CAPTURE_SCENARIOS } from './scenarios-capture.mjs'
import { EXTENSION_SCENARIOS } from './scenarios-extensions.mjs'

export const SCENARIOS = [
  ...CORE_SCENARIOS,
  ...VAULT_SCENARIOS,
  ...CAPTURE_SCENARIOS,
  ...EXTENSION_SCENARIOS
]
