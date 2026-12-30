import * as React from 'react'
import { cn } from '@/lib/utils'

// The height a textarea needs for `text`, measured on a hidden copy beside it. The copy is measured rather than the
// field itself because collapsing the real one to read its scrollHeight makes a scrolled dialog jump on every key.
function contentHeight(el: HTMLTextAreaElement, text: string) {
  const copy = el.cloneNode() as HTMLTextAreaElement
  copy.removeAttribute('id')
  copy.removeAttribute('name')
  copy.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;height:auto;width:${el.offsetWidth}px;`
  copy.value = text

  el.after(copy)
  // scrollHeight leaves out the border, which the border-box height includes.
  const height = copy.scrollHeight + copy.offsetHeight - copy.clientHeight
  copy.remove()

  return height
}

// The textarea sizes itself to its text with `field-sizing: content`. Safari before 26.2 and Firefox do not have it
// and fall back to the default two rows, so the field stands a line too tall when empty and does not grow. There,
// `rows={1}` gives the one-line start and the height is set from the content by hand (max-h still caps it).
// `rows` is ignored where field-sizing works. An uncontrolled textarea is left alone: its caller sets the height.
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  const ref = React.useRef<HTMLTextAreaElement>(null)
  const { value, placeholder } = props

  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el || value === undefined || CSS.supports('field-sizing', 'content')) return

    // An empty field has to fit its placeholder, which scrollHeight does not count: measure it as if it were text.
    const fit = () => {
      el.style.height = `${contentHeight(el, String(value) || placeholder || '')}px`
    }
    fit()

    // The text wraps differently when the width changes (rotation, a resized window, padding classes).
    let width = el.offsetWidth
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return
      width = el.offsetWidth
      fit()
    })
    observer.observe(el)

    return () => observer.disconnect()
  }, [value, placeholder, className])

  return (
    <textarea
      ref={ref}
      rows={1}
      data-slot="textarea"
      className={cn(
        'placeholder:text-andy aria-invalid:border-lucian flex field-sizing-content max-h-40 w-full resize-none overflow-y-auto rounded-xl border p-4 text-base font-medium wrap-anywhere outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
