// Password generator: crypto.randomBytes with unbiased rejection sampling and
// strict input bounds. Pure Node module (no Electron) so it is unit-testable.

import { randomBytes } from 'node:crypto'
import type { VaultGenerateInput } from '../../shared/vault.ts'

export const MIN_GENERATED_LENGTH = 8
export const MAX_GENERATED_LENGTH = 128

const CHARACTER_SETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/'
} as const

type ClassName = keyof typeof CHARACTER_SETS

export class GeneratorInputError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'GeneratorInputError'
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Validate the generator request and return only the enabled classes. */
export function validateGeneratorInput(input: unknown): {
  length: number
  classes: ClassName[]
} {
  if (!isPlainObject(input)) throw new GeneratorInputError('shape')
  const length = input.length
  if (
    typeof length !== 'number' ||
    !Number.isInteger(length) ||
    length < MIN_GENERATED_LENGTH ||
    length > MAX_GENERATED_LENGTH
  ) {
    throw new GeneratorInputError('length')
  }
  const classes: ClassName[] = []
  for (const name of ['upper', 'lower', 'digits', 'symbols'] as const) {
    if (typeof input[name] !== 'boolean') throw new GeneratorInputError(name)
    if (input[name] === true) classes.push(name)
  }
  if (classes.length === 0) throw new GeneratorInputError('classes')
  if (length < classes.length) throw new GeneratorInputError('length-classes')
  return { length, classes }
}

function randomIndex(maxExclusive: number, random: (size: number) => Uint8Array): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 256) {
    throw new GeneratorInputError('range')
  }
  const limit = Math.floor(256 / maxExclusive) * maxExclusive
  for (let attempt = 0; attempt < 100_000; attempt++) {
    const bytes = random(1)
    if (!bytes || bytes.length !== 1) throw new GeneratorInputError('random')
    const value = bytes[0]
    if (value < limit) return value % maxExclusive
  }
  throw new GeneratorInputError('random-exhausted')
}

/**
 * Generate a password containing at least one character from every enabled
 * class. Every character and the final shuffle use unbiased rejection
 * sampling over bytes from `random` (default crypto.randomBytes).
 */
export function generatePassword(
  input: unknown,
  random: (size: number) => Uint8Array = randomBytes
): string {
  const { length, classes } = validateGeneratorInput(input)
  const pools = classes.map((name) => CHARACTER_SETS[name])
  const combined = pools.join('')
  const chars: string[] = []
  for (const pool of pools) {
    chars.push(pool[randomIndex(pool.length, random)])
  }
  while (chars.length < length) {
    chars.push(combined[randomIndex(combined.length, random)])
  }
  // Fisher-Yates using the same unbiased byte selection.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1, random)
    const tmp = chars[i]
    chars[i] = chars[j]
    chars[j] = tmp
  }
  return chars.join('')
}

export type { VaultGenerateInput }
