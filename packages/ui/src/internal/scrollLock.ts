let lockCount = 0
let previousOverflow = ''

export function lockDocumentScroll(): () => void {
  if (lockCount === 0) {
    previousOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
  }
  lockCount += 1
  let released = false
  return () => {
    if (released) return
    released = true
    lockCount -= 1
    if (lockCount === 0) {
      document.documentElement.style.overflow = previousOverflow
    }
  }
}
