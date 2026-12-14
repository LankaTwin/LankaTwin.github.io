import type { SVGProps } from 'react'

/** A bridge (deck on two arches), drawn to match the lucide icon set. */
export default function BridgeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M2 8h20M4 8v10M20 8v10M4 18a4 4 0 0 1 8 0M12 18a4 4 0 0 1 8 0" />
    </svg>
  )
}
