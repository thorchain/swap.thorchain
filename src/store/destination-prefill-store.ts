import { create } from 'zustand'

// A swap link's `destination=` (read by useUrlParams), offered in the recipient step for the buy
// asset the link named. Not persisted: it belongs to the link that was opened, not to the next
// visit. Cleared when the buy asset changes, when the user edits the field, and once a swap is sent.
export interface DestinationPrefill {
  destination: string
  // Identifier of the buy asset the link named.
  buyAsset: string
}

interface DestinationPrefillState {
  prefill?: DestinationPrefill
  setPrefill: (prefill?: DestinationPrefill) => void
}

export const useDestinationPrefillStore = create<DestinationPrefillState>()(set => ({
  prefill: undefined,

  setPrefill: prefill => set({ prefill })
}))

export const useDestinationPrefill = () => useDestinationPrefillStore(state => state.prefill)
export const useSetDestinationPrefill = () => useDestinationPrefillStore(state => state.setPrefill)
