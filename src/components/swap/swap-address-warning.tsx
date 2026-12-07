import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

type SwapWarningProps = {
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  text: string
  textAccent?: string
  className?: string
  classNameText?: string
}

export const SwapAddressWarning = ({ text, textAccent, checked, onCheckedChange, className, classNameText }: SwapWarningProps) => {
  return (
    <label className={cn('border-stroke-swap-bloc flex cursor-pointer items-center gap-4 rounded-xl border p-4 text-sm', className)}>
      <Checkbox
        className="size-6"
        checked={checked}
        onCheckedChange={value => {
          const active = document.activeElement
          if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur()
          onCheckedChange?.(value === true)
        }}
      />
      <div className="space-x-1">
        <span className={cn('text-txt-label-small', classNameText)}>{text}</span>
        {textAccent && <span className="text-jacob">{textAccent}</span>}
      </div>
    </label>
  )
}
