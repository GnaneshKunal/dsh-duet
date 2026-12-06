/**
 * Import a dsh package from the running host's own install.
 *
 * A linked plugin checkout has no copy of dsh's packages, and a second copy
 * would not share classes with the host anyway. Resolving from the launcher's
 * location yields the same module instances the host itself loaded.
 */

import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const hostRequire = createRequire(realpathSync(process.argv[1]))

export const hostImport = specifier => import(pathToFileURL(hostRequire.resolve(specifier)).href)
