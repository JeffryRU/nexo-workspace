/** UTF-8 sin `TextEncoder`/`Buffer` (core no tiene tipos de Node): solo para pruebas. */
export function utf8Bytes(text: string): Uint8Array {
  const out: number[] = []
  for (const ch of text) {
    const c = ch.codePointAt(0) as number
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return Uint8Array.from(out)
}

export const UPDATE_REPO = 'JeffryRU/nexo-workspace'

/** Respuesta de `/releases/latest` de GitHub, como la publica el workflow `release`. */
export function updateRelease(version = '1.2.0', extra: Record<string, unknown> = {}) {
  const base = `https://github.com/${UPDATE_REPO}/releases/download/v${version}`
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/${UPDATE_REPO}/releases/tag/v${version}`,
    draft: false,
    prerelease: false,
    published_at: '2026-12-01T10:00:00Z',
    body: 'Notas de la versión',
    assets: [
      {
        name: `nexo-workspace_${version}_linux_x64.AppImage`,
        browser_download_url: `${base}/nexo-workspace_${version}_linux_x64.AppImage`,
        size: 1000,
      },
      {
        name: `nexo-workspace_${version}_windows_x64-setup.exe`,
        browser_download_url: `${base}/nexo-workspace_${version}_windows_x64-setup.exe`,
        size: 900,
      },
      { name: 'SHA256SUMS', browser_download_url: `${base}/SHA256SUMS`, size: 300 },
    ],
    ...extra,
  }
}
