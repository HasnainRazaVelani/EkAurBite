import { useEffect } from 'react'
import { createPortal } from 'react-dom'

let openPortals = 0

export function Portal({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    openPortals += 1
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      openPortals = Math.max(0, openPortals - 1)
      if (openPortals === 0) {
        document.body.style.overflow = prevOverflow || ''
      }
    }
  }, [])

  return createPortal(children, document.body)
}
