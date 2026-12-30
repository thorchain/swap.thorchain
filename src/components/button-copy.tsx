import { MouseEvent, useState } from 'react'
import { Icon } from '@/components/icons'
import { copyText } from '@/lib/clipboard'

interface CopyButtonProps {
  text: string
  delay?: number
}

// A real <button>, not a clickable <svg>: iOS Safari does not reliably turn a tap on a bare SVG inside the mobile
// drawer into a click, so the copy never ran there. The negative margin gives a finger-sized target without
// moving the icon.
export const CopyButton = ({ text, delay = 1000 }: CopyButtonProps) => {
  const [isCopied, setIsCopied] = useState(false)

  const handleCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    if (isCopied) return

    const copied = await copyText(text, event.currentTarget)
    if (!copied) return

    setIsCopied(true)
    setTimeout(() => setIsCopied(false), delay)
  }

  return (
    <button
      type="button"
      aria-label="Copy"
      onClick={handleCopy}
      className="text-icon-btn-default -m-2 shrink-0 cursor-pointer p-2"
    >
      <Icon name={isCopied ? 'check' : 'copy'} className="pointer-events-none size-5" />
    </button>
  )
}
