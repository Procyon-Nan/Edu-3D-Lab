import { decodeBoardieUbp } from '@edu/runtimes'

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export async function decodeUbpText(ubpBase64: string): Promise<string> {
  return decodeBoardieUbp(ubpBase64)
}

export function ubpFilename(projectTitle: string, boardId: string): string {
  const title = projectTitle.trim()
  const base = title.length > 0 ? title : `microblocks-${boardId}`
  const safe = base
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.+$/g, '')
    .trim()
  return `${safe.length > 0 ? safe : `microblocks-${boardId}`}.ubp`
}

export function downloadUbp(text: string, projectTitle: string, boardId: string): string {
  const filename = ubpFilename(projectTitle, boardId)
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
  return filename
}
