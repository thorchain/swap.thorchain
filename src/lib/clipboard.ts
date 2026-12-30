// Copy through a selected off-screen textarea: the path for browsers that refuse or lack the async Clipboard API
// (iOS Safari outside what it counts as a user gesture, in-app webviews, insecure pages).
// `container` must sit inside any open modal: a focus trap pulls focus back from a textarea placed on <body>,
// and an unfocused textarea copies nothing.
const legacyCopy = (text: string, container: HTMLElement): boolean => {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  textarea.setAttribute('aria-hidden', 'true')
  // 16px keeps iOS from zooming the page when the textarea takes focus.
  textarea.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;'

  const previous = document.activeElement as HTMLElement | null
  container.appendChild(textarea)

  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    // iOS ignores select() on a textarea; it needs the explicit range.
    textarea.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    container.removeChild(textarea)
    previous?.focus?.({ preventScroll: true })
  }
}

// Resolves to whether the text reached the clipboard. Call it straight from the click handler: both paths need
// the user gesture. Pass the clicked element as `anchor` when it can sit inside a dialog or drawer.
export const copyText = async (text: string, anchor?: HTMLElement | null): Promise<boolean> => {
  const container = anchor?.parentElement ?? document.body

  if (!navigator.clipboard?.writeText) return legacyCopy(text, container)

  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (err) {
    console.log('Clipboard API refused, falling back: ', err)
    return legacyCopy(text, container)
  }
}

// Read the clipboard for a Paste button, handing the text to `onText`. Safari answers readText() with its own
// "Paste" bubble and rejects with NotAllowedError when the user dismisses it (as does any browser where the
// permission is denied); nothing was pasted then, so there is nothing to do but not throw.
export const pasteText = (onText: (text: string) => void): void => {
  const read = navigator.clipboard?.readText?.()
  if (!read) return

  read.then(onText).catch(err => console.log('Clipboard read refused: ', err))
}
