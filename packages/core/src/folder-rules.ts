import { AbsolutePath } from '@nexo/contracts'
import { DomainError } from './errors.ts'

/** Comprueba en el sistema que una ruta sea un directorio (la da el daemon; core no toca el disco). */
export type DirectoryCheck = (path: string) => Promise<boolean>

export const FOLDER_NOT_ABSOLUTE = 'la ruta debe ser absoluta'
export const FOLDER_MISSING = 'la carpeta no existe o no es un directorio'

/**
 * Regla única de carpetas (ajustes, espacios y agentes): ruta absoluta de Linux o Windows, sin caracteres de control,
 * y un directorio que exista. Falla con `INVALID_PARAMS` y el mismo mensaje en todos los sitios.
 */
export async function requireFolder(path: string, isDirectory: DirectoryCheck): Promise<string> {
  if (!AbsolutePath.safeParse(path).success) {
    throw new DomainError('INVALID_PARAMS', FOLDER_NOT_ABSOLUTE)
  }
  const ok = await isDirectory(path).catch(() => false)
  if (!ok) throw new DomainError('INVALID_PARAMS', FOLDER_MISSING)
  return path
}
