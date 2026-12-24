import { create } from 'zustand'

// Whether this visit opened from a swap link whose pair and amount were both applied (useUrlParams marks it).
// The swap button takes it once, when the first quote is in, and then offers the wallet dialog without waiting
// for a click. Not persisted: it describes one page load.
interface LinkArrivalState {
  arrived: boolean
  mark: () => void
  take: () => void
}

export const useLinkArrivalStore = create<LinkArrivalState>()(set => ({
  arrived: false,
  mark: () => set({ arrived: true }),
  take: () => set({ arrived: false })
}))
