import { Fragment } from 'react'
import { CheckIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

// The signatures a swap takes, in order, with the one being asked for now highlighted. `disabled` greys
// it out along with the button it sits above, while that button cannot be pressed.
export const SwapSteps = ({ steps, current, disabled }: { steps: string[]; current: number; disabled?: boolean }) => {
  return (
    <ol className="flex items-center gap-3 px-1 text-sm font-medium">
      {steps.map((label, index) => {
        const done = index < current
        const lit = index <= current && !disabled

        return (
          <Fragment key={label}>
            {index > 0 && <li aria-hidden className={cn('h-px flex-1', lit ? 'bg-green-default' : 'bg-blade')} />}
            <li className="flex items-center gap-2" aria-current={index === current ? 'step' : undefined}>
              <span
                className={cn(
                  'flex size-6 items-center justify-center rounded-full text-xs',
                  lit ? 'bg-green-default text-txt-green-default' : 'bg-btn-small-inactive text-txt-btn-small-inactive'
                )}
              >
                {done ? <CheckIcon size={14} strokeWidth={3} /> : index + 1}
              </span>
              <span className={lit ? 'text-txt-high-contrast' : 'text-txt-label-small'}>{label}</span>
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}
