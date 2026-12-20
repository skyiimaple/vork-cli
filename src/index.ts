#!/usr/bin/env node
import { createProgram } from './program.js'

try {
  const program = await createProgram()
  await program.parseAsync(process.argv)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
