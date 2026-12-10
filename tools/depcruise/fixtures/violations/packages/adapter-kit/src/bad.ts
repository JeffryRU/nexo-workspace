// Viola: adapter-kit solo importa contracts (y node:*): ni core ni librerias.
import { spawn } from 'node:child_process'
import * as fc from 'fast-check'
import { coreThing } from '../../core/src/thing.ts'

export const bad = [spawn, fc, coreThing]
